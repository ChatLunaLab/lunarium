import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Context } from 'cordis'
import { installNamespace } from 'chatluna/namespace'
import {
  CharacterWorldService,
  type CharacterWorldServiceConfig,
  decayNeeds,
  defaultNeeds,
  deriveMoodLabel,
  type LayoutItem,
  layoutRoom,
  ROOM_GRID,
  upsertThought,
  weatherLabelFor
} from '../src/index'

const TEST_CONFIG: CharacterWorldServiceConfig = {
  defaultMode: 'deterministic',
  tickMinutes: 60,
  idleFreezeDays: 3,
  dailyLlmBudget: 6,
  model: '@chat',
  smallModel: '@small'
}

function createService() {
  const ctx = installNamespace(new Context())
  const service = new CharacterWorldService(ctx, TEST_CONFIG)
  return { ctx, service }
}

test('draft wizard generates multi-resident co-living world without LLM and commits cleanly', async () => {
  const { ctx, service } = createService()

  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['luna', 'sora'],
    useLlm: false,
    mode: 'deterministic',
    worldName: '测试星光屋'
  })

  assert.equal(draft.usedLlm, false)
  assert.equal(draft.name, '测试星光屋')
  assert.equal(draft.residents.length, 2)
  // 2 common rooms (living + kitchen) + 2 private resident rooms
  assert.equal(draft.rooms.length, 4)
  assert.equal(draft.relations.length, 1)
  assert.ok(draft.objects.some((obj) => obj.pluginKind === 'computer'))
  assert.ok(draft.objects.some((obj) => obj.pluginKind === 'diary'))
  assert.ok(draft.objects.some((obj) => obj.pluginKind === 'album'))
  assert.ok(draft.items.length >= 4)

  // User customizes draft before committing
  draft.name = '改造后的星光公寓'
  const committed = await service.commitDraft(draft, Date.now())
  assert.equal(committed.world?.name, '改造后的星光公寓')
  assert.equal(committed.residents.length, 2)
  assert.equal(committed.schedules.length, 2)

  await ctx.fiber.dispose()
})

test('deterministic simulation ticks, lazy catch-up, co-living social encounters, and gift lure weights work with 0 LLM calls', async () => {
  const { ctx, service } = createService()
  const baseNow = new Date(2026, 11, 18, 10, 0).getTime()

  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['luna', 'sora'],
    useLlm: false,
    mode: 'deterministic'
  })
  await service.commitDraft(draft, baseNow)

  // Gift an item (Travel Frog style)
  const gift = await service.giftItem({
    presetId: 'luna',
    name: '宇治抹茶包',
    description: '放进房间茶盘的抹茶包',
    tags: ['tea', 'cozy']
  })
  assert.equal(gift.kind, 'gift')
  assert.ok(service.residentOf('luna')!.thoughts.some((t) => t.category === 'gift'))

  // Advance by 6 hours → triggers lazy milestone catch-up without spamming events
  const later = baseNow + 6 * 3_600_000
  const snap = await service.tick(later, { allowAutonomous: false, allowSocialLlm: false })
  assert.ok(snap.events.some((evt) => evt.kind === 'offline_summary'))
  assert.equal(snap.residents.length, 2)

  // Move in a 3rd resident dynamically into the existing world
  const third = await service.moveInPreset('mika', later)
  assert.equal(third.presetId, 'mika')
  assert.equal(service.residents().length, 3)
  assert.equal(service.snapshot(later).relations.length, 3)

  await ctx.fiber.dispose()
})

test('live <plan> updates today future blocks and queues tomorrow pending plans', async () => {
  const { ctx, service } = createService()
  const baseNow = new Date(2026, 11, 18, 10, 0).getTime()

  const draft = await service.generateDraft({
    template: 'neighborhood',
    presetIds: ['luna'],
    useLlm: false,
    mode: 'deterministic'
  })
  await service.commitDraft(draft, baseNow)

  // Reject modifying past block
  const pastRes = await service.applyPlan(
    'luna',
    { at: '07:00-08:00', activity: '补觉', kind: 'sleep', source: 'chat' },
    baseNow
  )
  assert.equal(pastRes.ok, false)

  // Accept future block today
  const futureRes = await service.applyPlan(
    'luna',
    { at: '20:00-22:00', activity: '陪群友联机', kind: 'free', mood: '期待', source: 'chat' },
    baseNow
  )
  assert.equal(futureRes.ok, true)
  const blockAt2030 = service.activeBlockOf('luna', new Date(2026, 11, 18, 20, 30).getTime())
  assert.equal(blockAt2030?.current.activity, '陪群友联机')

  // Accept tomorrow pending plan
  const tomorrowRes = await service.applyPlan(
    'luna',
    { at: 'tomorrow 10:00-12:00', activity: '逛漫展', kind: 'outing', source: 'chat' },
    baseNow
  )
  assert.equal(tomorrowRes.ok, true)
  assert.equal(tomorrowRes.record?.pending.length, 1)

  await ctx.fiber.dispose()
})

test('categorized thought buffer caps one slot per category and decayNeeds recovers energy during sleep', () => {
  const now = 100_000
  let thoughts = upsertThought(
    [],
    { id: 't1', category: 'gift', label: '收到花', valence: 8, createdAt: now, expiresAt: now + 50_000 },
    now
  )
  thoughts = upsertThought(
    thoughts,
    { id: 't2', category: 'gift', label: '收到超大惊喜', valence: 16, createdAt: now + 1000, expiresAt: now + 50_000 },
    now + 1000
  )
  assert.equal(thoughts.length, 1)
  assert.equal(thoughts[0]!.id, 't2')

  const tired = { ...defaultNeeds(), energy: 25 }
  const rested = decayNeeds(tired, 60, 2, 'sleep')
  assert.ok(rested.energy > tired.energy)
  assert.equal(typeof deriveMoodLabel(rested, thoughts, now + 1000), 'string')
})

test('hard sleep lock prevents nighttime furniture wandering, enforces sleep guard, and models wake-up grumpiness', async () => {
  const { ctx, service } = createService()
  const nightNow = new Date(2026, 11, 18, 2, 30).getTime()

  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['murasame'],
    useLlm: false,
    mode: 'deterministic'
  })
  const snap = await service.commitDraft(draft, nightNow)

  // Nighttime weather is nocturnal and never says sunshine
  assert.equal(snap.world?.weather, 'starry')
  assert.ok(!weatherLabelFor('sunny', 2).includes('太阳'))

  // Immediately locked asleep on own bed at 02:30
  const resident = service.residentOf('murasame')!
  assert.equal(resident.sleep?.state, 'asleep')
  assert.equal(resident.activityKind, 'sleep')
  assert.equal(resident.currentRoomId, resident.homeRoomId)

  // Trying to use computer while asleep is blocked unless forceWake is set
  const computer = snap.objects.find((o) => o.pluginKind === 'computer')!
  const blocked = await service.interactWithObject({
    presetId: 'murasame',
    roomId: computer.roomId,
    objectId: computer.id,
    note: '打开电脑'
  })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.blockedBySleep, true)

  // Autonomous trigger also respects hard sleep lock
  const autoRes = await service.triggerAutonomous('murasame', { now: nightNow })
  assert.equal(autoRes.ran, false)
  assert.equal(autoRes.reason, 'sleeping')

  // Waking up abruptly at 02:30 triggers groggy state + grumpiness + awake grace window
  const wake = await service.wakeUpResident('murasame', { style: 'abrupt', now: nightNow })
  assert.equal(wake.ok, true)
  assert.ok(wake.grumpiness >= 2)
  assert.equal(service.residentOf('murasame')!.sleep?.state, 'groggy')
  assert.ok((service.residentOf('murasame')!.sleep?.awakeUntil ?? 0) > nightNow)

  // Comforting back to sleep re-locks asleep on own bed
  const sleepBack = await service.sendBackToSleep('murasame', nightNow + 60_000)
  assert.equal(sleepBack.ok, true)
  assert.equal(service.residentOf('murasame')!.sleep?.state, 'asleep')

  await ctx.fiber.dispose()
})

test('food delivery FSM progresses ordered -> arrived -> eating -> completed and leaves food at door if asleep', async () => {
  const { ctx, service } = createService()
  const noon = new Date(2026, 11, 18, 12, 0).getTime()

  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['luna'],
    useLlm: false,
    mode: 'deterministic'
  })
  await service.commitDraft(draft, noon)

  const orderRes = await service.orderDelivery({
    presetId: 'luna',
    dish: '日式豚骨拉面',
    shop: '街角拉面馆',
    etaMin: 20,
    orderedBy: 'user',
    now: noon
  })
  assert.equal(orderRes.ok, true)
  assert.equal(service.residentOf('luna')!.activeDelivery?.status, 'ordered')

  // Advance 22 minutes -> arrives at door and awake resident starts eating
  await service.tick(noon + 22 * 60_000, { allowAutonomous: false, allowSocialLlm: false })
  assert.equal(service.residentOf('luna')!.activeDelivery?.status, 'eating')

  // Advance another 25 minutes -> finishes eating, restores hunger & clears activeDelivery
  await service.tick(noon + 47 * 60_000, { allowAutonomous: false, allowSocialLlm: false })
  const afterEat = service.residentOf('luna')!
  assert.equal(afterEat.activeDelivery, undefined)
  assert.ok(afterEat.thoughts.some((th) => th.category === 'food'))
  assert.ok(afterEat.pendingShares.some((s) => s.summary.includes('日式豚骨拉面')))

  await ctx.fiber.dispose()
})

test('pluggable external real-device driver (e.g. future computer_use) integrates cleanly and persists object state', async () => {
  const { ctx, service } = createService()
  const dayNow = new Date(2026, 11, 18, 15, 0).getTime()

  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['luna'],
    useLlm: false,
    mode: 'deterministic'
  })
  const snap = await service.commitDraft(draft, dayNow)
  const computer = snap.objects.find((o) => o.pluginKind === 'computer')!

  const dispose = service.registerObjectDriver({
    id: 'plugin:computer-use',
    mode: 'device',
    label: '真实桌面 (Computer Use)',
    description: 'Mock real desktop driver',
    supportedKinds: ['computer'],
    availability: () => ({ available: true, resolvedTarget: 'desktop:local' }),
    capabilities: () => [{ id: 'screenshot', label: '截屏查看', description: '读取真实屏幕', effect: 'read' }],
    inspect: async () => ({
      ok: true,
      usedMode: 'device',
      driverLabel: '真实桌面 (Computer Use)',
      summary: '查看了真实桌面',
      observation: '屏幕上正开着 VS Code 和一个音乐播放器。',
      statePatch: { activeApp: 'VS Code', screenSummary: '开着 VS Code 和音乐播放器' }
    }),
    interact: async (_ctx, req) => ({
      ok: true,
      usedMode: 'device',
      driverLabel: '真实桌面 (Computer Use)',
      summary: `操控真实桌面：${req.action ?? '打开浏览器'}`,
      observation: `已在真实桌面执行「${req.action ?? '打开浏览器'}」，当前显示 ChatLuna 仓库页面。`,
      statePatch: { power: 'on', activeApp: 'Chrome', screenSummary: 'ChatLuna 仓库页面' }
    })
  })

  await service.configureObject(computer.id, {
    binding: { mode: 'device', driverId: 'plugin:computer-use' }
  })

  const obs = await service.inspectObject('luna', computer.id, dayNow)
  assert.equal(obs.ok, true)
  assert.equal(obs.usedMode, 'device')
  assert.ok(obs.observation.includes('VS Code'))

  const inter = await service.interactWithObject({
    presetId: 'luna',
    roomId: computer.roomId,
    objectId: computer.id,
    note: '打开浏览器看代码'
  })
  assert.equal(inter.ok, true)
  assert.equal(inter.usedMode, 'device')
  assert.ok(inter.observation?.includes('ChatLuna 仓库页面'))
  assert.equal(service.objectOf(computer.id)?.state['activeApp'], 'Chrome')

  dispose()
  await ctx.fiber.dispose()
})

test('surgical schedule block update/regeneration, activity reroll, and room regeneration work cleanly', async () => {
  const { ctx, service } = createService()
  const dayNow = new Date(2026, 11, 18, 15, 0).getTime()

  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['luna'],
    useLlm: false,
    mode: 'deterministic'
  })
  const snap = await service.commitDraft(draft, dayNow)

  const editRes = await service.updateScheduleBlock('luna', 2, { activity: '和朋友喝下午茶', mood: '开心' }, dayNow)
  assert.equal(editRes.ok, true)
  assert.equal(editRes.record?.blocks[2]?.activity, '和朋友喝下午茶')

  const regenBlockRes = await service.regenerateScheduleBlock('luna', 2, false, dayNow)
  assert.equal(regenBlockRes.ok, true)

  const rerollRes = await service.rerollActivity('luna', dayNow)
  assert.equal(rerollRes.ok, true)

  const homeRoom = snap.rooms.find((r) => r.ownerPresetId === 'luna')!
  const regenRoomRes = await service.regenerateRoom(homeRoom.id, dayNow)
  assert.equal(regenRoomRes.ok, true)

  await ctx.fiber.dispose()
})

test('addObject rejects unknown spec keys instead of placing a fallback object', async () => {
  const { ctx, service } = createService()
  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['luna'],
    useLlm: false,
    mode: 'deterministic'
  })
  await service.commitDraft(draft, Date.now())
  const roomId = draft.rooms[0]!.id
  const before = draft.objects.length
  for (const room of draft.rooms) {
    const cells = draft.objects
      .filter((obj) => obj.roomId === room.id && !obj.pos.wall)
      .flatMap((obj) => floorCells(obj.pos))
    assert.equal(new Set(cells).size, cells.length, `floor furniture overlaps in ${room.name}`)
  }

  await assert.rejects(service.addObject({ roomId, specKey: 'no_such_spec' }), /Unknown object spec/)
  const added = await service.addObject({ roomId, specKey: 'sofa' })
  assert.equal(added.pluginKind, 'furniture')
  assert.equal(service.snapshot().objects.length, before + 1)

  await ctx.fiber.dispose()
})

const BEDROOM: readonly LayoutItem[] = [
  { id: 'door', key: 'door', mount: 'wall', side: 'west', w: 1 },
  { id: 'window', key: 'window', mount: 'wall', side: 'north', w: 2 },
  { id: 'bed', key: 'bed', mount: 'floor', w: 2, d: 3, zone: 'corner' },
  { id: 'computer', key: 'computer', mount: 'floor', w: 2, d: 1, zone: 'wall' },
  { id: 'phone', key: 'phone', mount: 'floor', w: 1, d: 1, zone: 'near:bed' },
  { id: 'diary', key: 'diary', mount: 'floor', w: 1, d: 1, zone: 'near:computer' },
  { id: 'shelf', key: 'bookshelf', mount: 'floor', w: 2, d: 1, zone: 'wall' },
  { id: 'easel', key: 'easel', mount: 'floor', w: 1, d: 1, zone: 'corner' },
  { id: 'mic', key: 'microphone', mount: 'floor', w: 1, d: 1 },
  { id: 'sofa', key: 'sofa', mount: 'floor', w: 3, d: 1, zone: 'center' }
]

function floorCells(pos: { x: number; y: number; w?: number; d?: number }) {
  const w = pos.w ?? 1
  const d = pos.d ?? 1
  const c = Math.round((pos.x / 100) * ROOM_GRID.cols - w / 2)
  const r = Math.round((pos.y / 100) * ROOM_GRID.rows - d / 2)
  return Array.from({ length: d }, (_, dr) =>
    Array.from({ length: w }, (_, dc) => (r + dr) * ROOM_GRID.cols + c + dc)
  ).flat()
}

test('layoutRoom is deterministic per seed and keeps floor furniture apart and reachable from the door', () => {
  for (const seed of ['room_a', 'room_b', 'room_c', 'room_d', 'room_e']) {
    const layout = layoutRoom(seed, BEDROOM)
    assert.deepEqual(layoutRoom(seed, BEDROOM), layout)
    assert.equal(layout.size, BEDROOM.length)

    const door = layout.get('door')!
    assert.equal(door.wall, 'west')
    assert.equal(layout.get('window')!.wall, 'north')

    const footprints = BEDROOM.filter((item) => item.mount === 'floor').map((item) => floorCells(layout.get(item.id)!))
    const cells = footprints.flat()
    assert.equal(new Set(cells).size, cells.length, `overlap in ${seed}`)

    const doorCell = Math.floor((door.y / 100) * ROOM_GRID.rows) * ROOM_GRID.cols
    assert.ok(!cells.includes(doorCell), `doorway blocked in ${seed}`)

    const blocked = new Set(cells)
    const seen = new Set([doorCell])
    const queue = [doorCell]
    for (let cell = queue.shift(); cell !== undefined; cell = queue.shift()) {
      const c = cell % ROOM_GRID.cols
      const next = [
        c > 0 ? cell - 1 : -1,
        c < ROOM_GRID.cols - 1 ? cell + 1 : -1,
        cell - ROOM_GRID.cols,
        cell + ROOM_GRID.cols
      ]
      for (const n of next) {
        if (n < 0 || n >= ROOM_GRID.cols * ROOM_GRID.rows || blocked.has(n) || seen.has(n)) continue
        seen.add(n)
        queue.push(n)
      }
    }
    for (const footprint of footprints) {
      const touches = footprint.some((cell) =>
        [cell - 1, cell + 1, cell - ROOM_GRID.cols, cell + ROOM_GRID.cols].some((n) => seen.has(n))
      )
      assert.ok(touches, `unreachable furniture in ${seed}`)
    }
  }
})

test('layoutRoom still places every item when the room is overfull', () => {
  const crowded: LayoutItem[] = Array.from({ length: 12 }, (_, i) => ({
    id: `box${i}`,
    key: 'sofa',
    mount: 'floor',
    w: 3,
    d: 2
  }))
  const layout = layoutRoom('crowded', crowded)
  assert.equal(layout.size, crowded.length)
  for (const pos of layout.values()) {
    assert.ok(pos.x > 0 && pos.x < 100 && pos.y > 0 && pos.y < 100)
  }
})
