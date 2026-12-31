import {
  addDaysToKey,
  dailyThemeFor,
  dayContextFor,
  exploreChannelsForResident,
  listChannelSummaries,
  listLiveScheduleJobs,
  listOccurrencesInRange,
  normalizeCalendarDate,
  parsePlanDateSpec,
  pickVariedDish,
  pickVariedOutingArtifact,
  synthesizeDream
} from '../src/index'
import { AutonomousHeartbeat } from '../src/autonomous'
import { ObjectDriverRegistry } from '../src/drivers'
import type { WorldStore } from '../src/database'
import type { WorldCalendarEntry } from '../src/types'
import {
  buildWorldSettingsSchema,
  formValueToSettingsPatch,
  settingsToFormValue
} from '../../../plugin/character-world-webui/src/schema'
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Context } from 'cordis'
import { installNamespace } from 'chatluna/namespace'
import {
  appendPendingShare,
  CharacterWorldService,
  type CharacterWorldServiceConfig,
  eventSummaryFor,
  generateDeterministicBlocks,
  type PendingShare,
  rankShares,
  repairBlocks,
  type WorldMode,
  type WorldScheduleBlock
} from '../src/index'

const HOUR = 3_600_000
const TEN_AM = new Date(2026, 11, 18, 10, 0).getTime()
const CONFIG: CharacterWorldServiceConfig = {
  defaultMode: 'deterministic',
  tickMinutes: 60,
  idleFreezeDays: 3,
  dailyLlmBudget: 6,
  model: '@chat',
  smallModel: '@small'
}

type Extract = (schema: unknown, input: { prompt: string }) => Promise<unknown>

/** Only the calls the world service makes; anything else a test forgets to stub fails loudly. */
function provide(ctx: Context, name: string, value: unknown) {
  ctx.provide(name as never)
  ctx.set(name as never, value as never)
}

async function createWorld(
  options: { presetIds?: string[]; mode?: WorldMode; extract?: Extract; tools?: unknown; database?: unknown } = {}
) {
  const ctx = installNamespace(new Context())
  if (options.database) provide(ctx, 'database', options.database)
  if (options.tools) provide(ctx, 'tools', options.tools)
  const service = new CharacterWorldService(ctx, CONFIG)
  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: options.presetIds ?? ['luna'],
    useLlm: false,
    mode: options.mode ?? 'deterministic'
  })
  await service.commitDraft(draft, TEN_AM)
  if (options.extract) provide(ctx, 'chatluna:extract', options.extract)
  return { ctx, service }
}

const block = (
  start: string,
  end: string,
  activity = '看书',
  kind: WorldScheduleBlock['kind'] = 'free'
): WorldScheduleBlock => ({ start, end, kind, activity, mood: '平静' })

const GOOD_DAY = [
  block('06:00', '08:00', '睡觉', 'sleep'),
  block('08:00', '12:00', '画画'),
  block('12:00', '18:00', '上课', 'busy'),
  block('18:00', '23:00', '打游戏'),
  block('23:00', '06:00', '睡觉', 'sleep')
]

function clockSpan(blocks: readonly WorldScheduleBlock[]) {
  for (let i = 0; i < blocks.length; i += 1) {
    assert.equal(blocks[i]!.end, blocks[(i + 1) % blocks.length]!.start, `gap or overlap after ${blocks[i]!.activity}`)
  }
}

test('repairBlocks closes gaps, trims overlaps and wraps a night crossing the day boundary', () => {
  const repaired = repairBlocks(
    [
      block('23:00', '07:30', '睡觉', 'sleep'),
      block('07:30', '12:30'),
      block('12:00', '18:00', '上课', 'busy'),
      block('18:30', '23:00', '打游戏'),
      block('乱写', '09:00')
    ],
    6
  )!
  clockSpan(repaired)
  assert.deepEqual([repaired[0]!.kind, repaired[0]!.start, repaired[0]!.end], ['sleep', '06:00', '07:30'])
  assert.equal(repaired.at(-1)!.kind, 'sleep')

  assert.equal(repairBlocks([block('08:00', '10:00'), block('10:00', '11:00'), block('11:00', '12:00')], 6), undefined)
  assert.equal(repairBlocks([block('00:00', '08:00'), block('08:00', '16:00'), block('16:00', '24:00')], 0)?.length, 3)
})

test('late risers and night owls get a full day with their own sleep window', async () => {
  const { ctx, service } = await createWorld()
  const world = service.currentWorld()!
  const luna = service.residentOf('luna')!
  for (const [sleepWindow, asleepAt] of [
    ['03:00-11:00', '10:30'],
    ['09:00-17:00', '12:00'],
    ['23:00-07:00', '06:30']
  ] as const) {
    const char = { ...luna, personaProfile: { ...luna.personaProfile, sleepWindow } }
    const blocks = generateDeterministicBlocks(world, char, '2026-12-18', [])
    clockSpan(blocks)
    const at = blocks.find((b) => b.start <= asleepAt && (asleepAt < b.end || b.end < b.start))!
    assert.equal(at.kind, 'sleep', `${sleepWindow} should be asleep at ${asleepAt}`)
  }
  await ctx.fiber.dispose()
})

test('regenerating keeps agreed plans, tomorrow plans and history, and a failed attempt changes nothing', async () => {
  let reply: () => unknown = () => ({ blocks: GOOD_DAY })
  const { ctx, service } = await createWorld({ extract: async () => reply() })
  await service.applyPlan('luna', { at: '20:00-22:00', activity: '陪群友联机', source: 'chat' }, TEN_AM)
  await service.applyPlan('luna', { at: 'tomorrow 10:00-12:00', activity: '逛漫展', source: 'chat' }, TEN_AM)

  const record = await service.regenerateSchedule('luna', true, TEN_AM)
  assert.equal(record.source, 'generated')
  assert.equal(record.changes.length, 2)
  assert.equal(record.pending[0]?.activity, '逛漫展')
  clockSpan(record.blocks)
  assert.ok(record.blocks.some((b) => b.activity === '陪群友联机' && b.start === '20:00' && b.end === '22:00'))

  reply = () => {
    throw new Error('model down')
  }
  assert.deepEqual(await service.regenerateSchedule('luna', true, TEN_AM), record)
  // All day awake is refused as well.
  reply = () => ({ blocks: GOOD_DAY.map((b) => ({ ...b, kind: 'free' })) })
  assert.deepEqual(await service.regenerateSchedule('luna', true, TEN_AM), record)

  // Tomorrow honors the plan even though the model ignored it.
  reply = () => ({ blocks: GOOD_DAY })
  await service.tick(TEN_AM + 24 * HOUR, { allowAutonomous: false, allowSocialLlm: false })
  assert.equal(service.activeBlockOf('luna', TEN_AM + 25 * HOUR)?.current.activity, '逛漫展')
  await ctx.fiber.dispose()
})

test('a plan already under way only changes the rest of its time', async () => {
  const { ctx, service } = await createWorld()
  const before = service.activeBlockOf('luna', TEN_AM - HOUR)!.current.activity
  const result = await service.applyPlan('luna', { at: '08:00-11:00', activity: '临时开会', source: 'chat' }, TEN_AM)
  assert.equal(result.ok, true)
  assert.equal(service.activeBlockOf('luna', TEN_AM - HOUR)!.current.activity, before)
  assert.equal(service.activeBlockOf('luna', TEN_AM + HOUR / 2)!.current.activity, '临时开会')
  await ctx.fiber.dispose()
})

test('planning sees the weekday and stays within its context limit', async () => {
  let prompt = ''
  const { ctx, service } = await createWorld({
    extract: async (_schema, input) => {
      prompt = input.prompt
      return { blocks: GOOD_DAY }
    }
  })
  await service.regenerateSchedule('luna', true, TEN_AM)
  assert.match(prompt, /2026-12-18, Friday/)
  assert.ok(prompt.length < 7000)
  await ctx.fiber.dispose()
})

test('offline nights are slept through instead of played as endless daytime', async () => {
  const { ctx, service } = await createWorld()
  // Dec 20, 06:30: the night began on the 19th, a day that was never planned.
  const now = new Date(2026, 11, 20, 6, 30).getTime()
  await service.tick(now, { allowAutonomous: false, allowSocialLlm: false })
  const sleep = service.residentOf('luna')!.sleep!
  assert.equal(sleep.state, 'asleep')
  assert.ok(now - sleep.asleepSince! > 5 * HOUR, `asleep for ${(now - sleep.asleepSince!) / HOUR}h`)
  await ctx.fiber.dispose()
})

test('catch-up writes each row once and old events are loaded and pruned by the database', async () => {
  const upserts: string[] = []
  const removes: { table: string; query: Record<string, unknown> }[] = []
  const reads: { table: string; cursor: unknown }[] = []
  const { ctx, service } = await createWorld({
    database: {
      get: async (table: string, _query: unknown, cursor: unknown) => {
        reads.push({ table, cursor })
        return []
      },
      upsert: async (table: string) => void upserts.push(table),
      remove: async (table: string, query: Record<string, unknown>) => void removes.push({ table, query })
    }
  })
  upserts.length = 0
  removes.length = 0
  await service.tick(TEN_AM + 47 * HOUR, { allowAutonomous: false, allowSocialLlm: false })
  assert.equal(upserts.filter((t) => t === 'chatluna_world_character').length, 1)
  assert.equal(removes.filter((r) => r.table === 'chatluna_world_event').length, 1)
  assert.ok(reads.length > 0)
  await ctx.fiber.dispose()
})

test('overlapping ticks run one after another and keep changes made while a model is thinking', async () => {
  let release = () => {}
  let started = () => {}
  const waiting = new Promise<void>((resolve) => (started = resolve))
  const gate = new Promise<void>((resolve) => (release = resolve))
  const { ctx, service } = await createWorld({
    extract: async () => {
      started()
      await gate
      return { blocks: GOOD_DAY }
    }
  })
  const nextDay = TEN_AM + 24 * HOUR
  const ticks = [1, 2].map(() => service.tick(nextDay, { allowAutonomous: false, allowSocialLlm: false }))
  await waiting
  await service.giftItem({ presetId: 'luna', name: '抹茶包' })
  release()
  await Promise.all(ticks)
  assert.ok(service.residentOf('luna')!.thoughts.some((t) => t.category === 'gift'))
  assert.equal(service.timeline({ kind: 'offline_summary' }).length <= 1, true)
  await ctx.fiber.dispose()
})

test('objects are occupied by whoever is there and free up when they leave', async () => {
  const { ctx, service } = await createWorld({ presetIds: ['luna', 'sora'] })
  const luna = service.residentOf('luna')!
  const [first, second] = service
    .snapshot()
    .objects.filter((o) => o.pluginKind === 'computer' || o.pluginKind === 'diary')
  for (const obj of [first!, second!]) {
    await service.interactWithObject({ presetId: luna.presetId, roomId: obj.roomId, objectId: obj.id, forceWake: true })
  }
  const holding = service.snapshot().objects.filter((o) => o.reservedBy.includes('luna'))
  assert.deepEqual(
    holding.map((o) => o.id),
    [second!.id]
  )
  await service.deleteObject(second!.id)
  assert.equal(service.residentOf('luna')!.currentObjectId, undefined)
  await ctx.fiber.dispose()
})

test('autonomous exploration only runs tools it was offered', async () => {
  const executed: string[] = []
  const tool = (name: string, effect?: string) => ({ name, description: name, traits: effect ? { effect } : undefined })
  let toolName = 'bash'
  const { ctx, service } = await createWorld({
    mode: 'autonomous',
    tools: {
      list: () => [tool('bash', 'exec'), tool('unlabelled'), tool('web_search', 'read'), tool('wiki', 'read')],
      define: () => () => {},
      execute: async (input: { name: string }) => {
        executed.push(input.name)
        return { ok: true, value: 'found' }
      }
    },
    extract: async () => ({ action: 'explore_tool', toolName })
  })
  const now = TEN_AM + HOUR
  for (toolName of ['bash', 'unlabelled']) {
    assert.equal((await service.triggerAutonomous('luna', { now })).reason, 'action-not-allowed')
  }
  toolName = 'wiki'
  assert.equal((await service.triggerAutonomous('luna', { now })).ran, true)
  await service.updateSettings({ allowAutonomousSearch: false })
  toolName = 'web_search'
  assert.equal((await service.triggerAutonomous('luna', { now })).reason, 'action-not-allowed')
  await service.updateSettings({ allowedAutonomousTools: ['bash'] })
  toolName = 'bash'
  assert.equal((await service.triggerAutonomous('luna', { now })).ran, true)
  assert.deepEqual(executed, ['wiki', 'bash'])
  await ctx.fiber.dispose()
})

test('a failing model is charged and cooled down instead of being called every tick', async () => {
  let calls = 0
  const { ctx, service } = await createWorld({
    mode: 'autonomous',
    extract: async () => {
      calls += 1
      throw new Error('down')
    }
  })
  await service.tick(TEN_AM + HOUR)
  await service.tick(TEN_AM + HOUR + 60_000)
  assert.equal(calls, 1)
  assert.equal(service.residentOf('luna')!.dailyLlmCalls, 1)
  await ctx.fiber.dispose()
})

test('shares are ranked by faded salience and an encounter reads from each side', () => {
  const share = (id: string, salience: number, ageHours: number, extra: Partial<PendingShare> = {}): PendingShare => ({
    id,
    summary: id,
    salience,
    createdAt: TEN_AM - ageHours * HOUR,
    ...extra
  })
  const ranked = rankShares(
    [share('new', 0.3, 0), share('big', 0.9, 6), share('told', 1, 0, { sharedAt: TEN_AM }), share('stale', 1, 80)],
    TEN_AM
  )
  assert.deepEqual(
    ranked.map((s) => s.id),
    ['big', 'new']
  )
  let list: PendingShare[] = [share('big', 0.9, 6)]
  for (let i = 0; i < 10; i += 1) list = appendPendingShare(list, share(`small${i}`, 0.2, 0))
  assert.equal(list.length, 8)
  assert.ok(list.some((s) => s.id === 'big'))

  const event = {
    id: 'e',
    worldId: 'w',
    presetId: 'luna',
    partnerPresetId: 'sora',
    kind: 'social' as const,
    title: '',
    content: '',
    summary: '碰到了 sora',
    day: '2026-12-18',
    createdAt: TEN_AM,
    meta: { partnerSummary: '碰到了 luna' }
  }
  assert.equal(eventSummaryFor(event, 'luna'), '碰到了 sora')
  assert.equal(eventSummaryFor(event, 'sora'), '碰到了 luna')
})

test('world tools act as the calling character, never as somebody else', async () => {
  type Run = (args: Record<string, unknown>, call: unknown) => Promise<{ ok: boolean }>
  const tools = new Map<string, Run>()
  const { ctx, service } = await createWorld({
    presetIds: ['luna', 'sora'],
    tools: {
      list: () => [],
      define: (tool: { name: string; run: Run }) => {
        tools.set(tool.name, tool.run)
        return () => {}
      }
    }
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const order = tools.get('world_order_delivery')!
  const asSora = { agent: { options: { presetId: 'sora' } } }
  assert.equal((await order({ presetId: 'luna', dish: '拉面' }, asSora)).ok, true)
  assert.equal(service.residentOf('sora')!.activeDelivery?.dish, '拉面')
  assert.equal(service.residentOf('luna')!.activeDelivery, undefined)
  assert.equal((await order({ dish: '拉面' }, {})).ok, false)
  assert.equal((await order({ presetId: 'nobody', dish: '拉面' }, {})).ok, false)
  await ctx.fiber.dispose()
})

function storeOf(service: CharacterWorldService): WorldStore {
  return (service as unknown as { store: WorldStore }).store
}

const flushEvents = () => new Promise<void>((resolve) => setImmediate(resolve))

function chatFixture(
  bindings = [
    { key: 'opaque-group', presetId: 'luna', direct: false },
    { key: 'opaque-private', presetId: 'luna', direct: true },
    { key: 'other-group', presetId: 'sora', direct: false }
  ]
) {
  const identities = bindings.map((b) => ({
    platform: 'test',
    selfId: 'bot',
    isDirect: b.direct,
    userId: b.key,
    channelId: b.key
  }))
  const wakes: unknown[] = []
  return {
    wakes,
    rhythm: () => () => {},
    async *places(filter: { where?: (value: { preset: string }) => boolean }) {
      for (let i = 0; i < bindings.length; i++)
        if (!filter.where || filter.where({ preset: bindings[i]!.presetId })) yield { identity: identities[i]! }
    },
    binding(identity: { userId: string }) {
      const binding = bindings.find((b) => b.key === identity.userId)!
      return { conversationKey: binding.key, preset: { preset: binding.presetId }, engine: { id: 'character' } }
    },
    async wake(identity: unknown, options: unknown) {
      wakes.push({ identity, options })
    }
  }
}

function observerFixture(count = 40) {
  const reads: string[] = []
  return {
    reads,
    recent(key: string, options: { since?: number; limit?: number }) {
      assert.equal(typeof options, 'object')
      reads.push(key)
      const data = Array.from({ length: count }, (_, idx) => ({
        time: TEN_AM + idx + 1,
        name: '群友',
        self: false,
        content: [{ type: 'text', text: `${key} 天文望远镜消息 ${idx}` }]
      })).filter((message) => message.time >= (options.since ?? 0))
      return options.limit === undefined ? data : data.slice(-options.limit)
    }
  }
}

test('calendar date parser accepts Chinese and multi-day prefixes without inventing invalid dates', () => {
  assert.equal(parsePlanDateSpec('明天10:00-12:00', '2026-12-18').day, '2026-12-19')
  assert.equal(parsePlanDateSpec('后天 10:00-12:00', '2026-12-18').day, '2026-12-20')
  assert.equal(parsePlanDateSpec('+20d 10:00-12:00', '2026-12-18').day, '2027-01-07')
  assert.equal(normalizeCalendarDate('2-29', '2026-12-18'), '02-29')
  for (const value of ['2026-02-30', '13-02', 'not a date', ''])
    assert.throws(() => normalizeCalendarDate(value, '2026-12-18'))
})

test('calendar recurrence respects anchors, leap days, world boundaries and pending-plan deduplication', () => {
  const entry: WorldCalendarEntry = {
    id: 'birthday',
    worldId: 'w',
    title: '生日',
    kind: 'birthday',
    date: '02-29',
    recurrence: 'yearly',
    source: 'user',
    tags: [],
    createdAt: 0,
    updatedAt: 0
  }
  const range = (entries: WorldCalendarEntry[], fromDay: string, toDay: string) =>
    listOccurrencesInRange({ worldId: 'w', entries, todayKey: fromDay, fromDay, toDay, includeBuiltins: false })
  assert.equal(range([entry], '2028-02-28', '2028-03-01').length, 1)
  assert.equal(range([entry], '2027-02-28', '2027-03-01').length, 0)
  assert.equal(range([{ ...entry, worldId: 'other' }], '2028-02-29', '2028-02-29').length, 0)
  assert.equal(range([{ ...entry, date: '2026-12-20', recurrence: 'monthly' }], '2026-11-20', '2026-11-20').length, 0)
  assert.throws(() => range([entry], '2026-12-20', '2026-12-18'))
  const plan = {
    ...entry,
    id: 'plan',
    kind: 'plan' as const,
    presetId: 'luna',
    title: '看展',
    date: '2026-12-20',
    time: '10:00',
    endTime: '12:00',
    recurrence: 'none' as const
  }
  const occurrences = listOccurrencesInRange({
    worldId: 'w',
    entries: [plan],
    todayKey: plan.date,
    fromDay: plan.date,
    toDay: plan.date,
    schedules: [
      {
        id: 's',
        worldId: 'w',
        presetId: 'luna',
        day: '2026-12-18',
        source: 'deterministic',
        generatedAt: 0,
        changes: [],
        blocks: [],
        pending: [{ day: plan.date, start: '10:00', end: '12:00', activity: '看展', kind: 'outing', source: 'chat' }]
      }
    ],
    includeBuiltins: false
  })
  assert.equal(occurrences.length, 1)
})

test('calendar CRUD and month views expose recurring occasions and reject malformed inputs', async () => {
  const { ctx, service } = await createWorld()
  const entry = await service.upsertCalendar(
    { presetId: 'luna', title: '生日', date: '12-20', kind: 'birthday', recurrence: 'yearly' },
    TEN_AM
  )
  assert.equal(service.upcomingCalendar('luna', TEN_AM).find((occ) => occ.entryId === entry.id)?.daysAway, 2)
  const month = await service.calendarMonth('2026-12', 'luna', TEN_AM)
  assert.equal(month.days.length, 31)
  assert.ok(month.days[19]!.occasions.some((occ) => occ.title === '生日'))
  await assert.rejects(service.calendarMonth('2026-13', undefined, TEN_AM))
  await assert.rejects(service.upsertCalendar({ title: 'oops', date: '2026-02-30' }, TEN_AM))
  await assert.rejects(service.upsertCalendar({ title: 'oops', date: '12-20' }, TEN_AM))
  await service.upsertCalendar({ id: entry.id, title: '特别的生日' }, TEN_AM)
  assert.equal(service.calendarEntries().find((e) => e.id === entry.id)?.date, '12-20')
  await service.deleteCalendar(entry.id)
  assert.ok(!service.calendarEntries().some((e) => e.id === entry.id))
  await ctx.fiber.dispose()
})

test('a future plan survives more than a week of schedule pruning and appears only once', async () => {
  const { ctx, service } = await createWorld()
  assert.ok(
    (
      await service.applyPlan(
        'luna',
        { at: '+20d 10:00-12:00', activity: '天文展览', kind: 'outing', source: 'chat' },
        TEN_AM
      )
    ).ok
  )
  assert.equal(service.upcomingCalendar('luna', TEN_AM, 30).filter((occ) => occ.title === '天文展览').length, 1)
  await service.tick(TEN_AM + 10 * 24 * HOUR, { allowAutonomous: false, allowSocialLlm: false })
  assert.ok(service.snapshot().schedules.some((rec) => rec.pending.some((plan) => plan.activity === '天文展览')))
  await service.tick(TEN_AM + 20 * 24 * HOUR, { allowAutonomous: false, allowSocialLlm: false })
  assert.ok(
    service
      .snapshot()
      .schedules.find((rec) => rec.day === '2027-01-07')!
      .blocks.some((b) => b.activity === '天文展览')
  )
  await ctx.fiber.dispose()
})

test('deleting a future calendar plan also removes its pending schedule commitment', async () => {
  const { ctx, service } = await createWorld()
  await service.applyPlan('luna', { at: '+3d 10:00-12:00', activity: '取消的看展', source: 'chat' }, TEN_AM)
  const entry = service.calendarEntries().find((e) => e.title === '取消的看展')!
  await service.deleteCalendar(entry.id)
  assert.ok(!service.snapshot().schedules.some((rec) => rec.pending.some((plan) => plan.activity === '取消的看展')))
  await assert.rejects(service.deleteCalendar('builtin_christmas'))
  await ctx.fiber.dispose()
})

test('daily themes remain unique across every rolling fortnight including cycle boundaries', () => {
  for (let start = 0; start < 30; start++) {
    const themes = Array.from({ length: 14 }, (_, i) => dailyThemeFor('w', addDaysToKey('2026-12-01', start + i)).id)
    assert.equal(new Set(themes).size, 14)
  }
})

test('logical day context keeps the prior weekday before dawn and carries calendar occasions', async () => {
  const { ctx, service } = await createWorld()
  const context = dayContextFor(service.currentWorld()!, new Date(2026, 11, 19, 2).getTime())
  assert.equal(context.day, '2026-12-18')
  assert.equal(context.weekday, 5)
  assert.equal(context.season, 'winter')
  await ctx.fiber.dispose()
})

test('seasonal menu and outing selection prefer unused dishes and keepsakes', () => {
  const input = {
    mealWindow: 'lunch' as const,
    season: 'winter' as const,
    weather: 'rainy' as const,
    recentDishNames: [],
    seed: 123
  }
  const first = pickVariedDish(input)
  const second = pickVariedDish({ ...input, recentDishNames: [first.dish] })
  assert.notEqual(first.dish, second.dish)
  const artifactInput = { season: 'winter' as const, weather: 'rainy' as const, existingItemNames: [], seed: 123 }
  const artifact = pickVariedOutingArtifact(artifactInput)
  assert.notEqual(
    artifact.name,
    pickVariedOutingArtifact({ ...artifactInput, existingItemNames: [artifact.name] }).name
  )
})

test('dream fragments are grounded in actual recent events and generated once after natural waking', async () => {
  const { ctx, service } = await createWorld()
  const store = storeOf(service)
  const resident = service.residentOf('luna')!
  const event = {
    id: 'motif',
    worldId: resident.worldId,
    presetId: 'luna',
    title: '蓝色天文馆',
    content: '',
    summary: '',
    kind: 'discovery' as const,
    createdAt: TEN_AM - HOUR,
    day: '2026-12-17'
  }
  const fragment = synthesizeDream(resident, [event], '2026-12-18', TEN_AM)
  assert.ok(fragment.content.includes('蓝色天文馆'))
  await store.appendEvent(event)
  await store.saveCharacter({
    ...resident,
    activityKind: 'sleep',
    lastTickAt: TEN_AM - 60_000,
    sleep: { ...resident.sleep!, state: 'asleep', asleepSince: TEN_AM - 9 * HOUR, naturalWakeAt: TEN_AM }
  })
  await service.tick(TEN_AM, { allowAutonomous: false, allowSocialLlm: false })
  assert.equal(service.residentOf('luna')!.lastDream?.day, '2026-12-18')
  await service.tick(TEN_AM + 15 * 60_000, { allowAutonomous: false, allowSocialLlm: false })
  assert.equal(service.timeline({ kind: 'dream' }).length, 1)
  await ctx.fiber.dispose()
})

test('ongoing story threads retain progress, finish and emit a milestone', async () => {
  const { ctx, service } = await createWorld()
  const thread = await service.upsertThread('luna', { title: '画星图', kind: 'creative', progress: 80 }, TEN_AM)
  const result = await service.progressThread('luna', TEN_AM)
  assert.equal(result.id, thread.id)
  assert.equal(result.progress, 100)
  assert.equal(result.status, 'completed')
  assert.ok(service.timeline({ kind: 'milestone' }).some((ev) => ev.title === '画星图'))
  await assert.rejects(service.upsertThread('luna', { title: '无效', progress: 101 }, TEN_AM))
  await ctx.fiber.dispose()
})

test('item usage and resident gifts enforce ownership and record both sides of an exchange', async () => {
  const { ctx, service } = await createWorld({ presetIds: ['luna', 'sora'] })
  const item = await service.giftItem({ presetId: 'luna', name: '点心', tags: ['food'] })
  await assert.rejects(service.useItem('sora', item.id, TEN_AM))
  await service.useItem('luna', item.id, TEN_AM)
  assert.equal(service.snapshot().items.find((i) => i.id === item.id)!.meta?.useCount, 1)
  const gift = await service.transferItem('luna', 'sora', item.id, TEN_AM)
  assert.equal(gift.ownerPresetId, 'sora')
  assert.equal(gift.roomId, service.residentOf('sora')!.homeRoomId)
  assert.equal(gift.objectId, undefined)
  await assert.rejects(service.transferItem('luna', 'sora', item.id, TEN_AM))
  assert.ok(service.timeline({ presetId: 'sora', kind: 'gift_exchange' }).length)
  await ctx.fiber.dispose()
})

test('movement records visits, rejects mismatched objects and obeys hard sleep lock', async () => {
  const { ctx, service } = await createWorld()
  const store = storeOf(service)
  const snapshot = service.snapshot()
  const obj = snapshot.objects[0]!
  const room = snapshot.rooms.find((r) => r.id !== obj.roomId)!
  assert.equal((await service.interactWithObject({ presetId: 'luna', roomId: room.id, objectId: obj.id })).ok, false)
  assert.equal((await service.moveResident('luna', room.id)).ok, true)
  assert.ok(service.timeline({ kind: 'visit' }).length)
  const resident = service.residentOf('luna')!
  await store.saveCharacter({ ...resident, activityKind: 'sleep', sleep: { ...resident.sleep!, state: 'asleep' } })
  assert.equal((await service.moveResident('luna', obj.roomId)).ok, false)
  await assert.rejects(service.useItem('luna', snapshot.items.find((i) => i.ownerPresetId === 'luna')!.id, TEN_AM))
  await ctx.fiber.dispose()
})

test('opaque private channels are never read or exposed by group exploration and shared summaries', async () => {
  const { ctx, service } = await createWorld({ presetIds: ['luna', 'sora'] })
  const chat = chatFixture()
  const observer = observerFixture()
  provide(ctx, 'chat', chat)
  provide(ctx, 'chatluna:chat_observer', observer)
  await flushEvents()
  const results = await exploreChannelsForResident(ctx, service.currentWorld()!, service.residentOf('luna')!)
  assert.deepEqual(
    results.channels.map((ch) => ch.conversationKey),
    ['opaque-group']
  )
  assert.ok(!observer.reads.includes('opaque-private') && !observer.reads.includes('other-group'))
  const summaries = await listChannelSummaries(ctx, service.currentWorld()!, service.residents())
  const privateSummary = summaries.find((ch) => ch.kind === 'private')!
  assert.deepEqual(privateSummary.activeSpeakers, [])
  assert.deepEqual(privateSummary.hotTopics, [])
  assert.ok(!observer.reads.includes('opaque-private'))
  await ctx.fiber.dispose()
})

test('group cursor pagination consumes the oldest unread page without advancing to wall-clock now', async () => {
  const { ctx, service } = await createWorld()
  provide(ctx, 'chat', chatFixture())
  provide(ctx, 'chatluna:chat_observer', observerFixture())
  await flushEvents()
  const first = await service.exploreGroups('luna', undefined, TEN_AM + HOUR)
  const second = await service.exploreGroups('luna', undefined, TEN_AM + HOUR)
  const third = await service.exploreGroups('luna', undefined, TEN_AM + HOUR)
  const fourth = await service.exploreGroups('luna', undefined, TEN_AM + HOUR)
  assert.deepEqual([first.totalUnread, second.totalUnread, third.totalUnread, fourth.totalUnread], [16, 16, 8, 0])
  assert.equal(first.updatedCursors['opaque-group'], TEN_AM + 16)
  await ctx.fiber.dispose()
})

test('a configured channel allowlist cannot grant access to an unbound conversation', async () => {
  const { ctx, service } = await createWorld()
  const observer = observerFixture()
  provide(ctx, 'chatluna:chat_observer', observer)
  await service.updateSettings({ browseChannels: ['unbound-private'] })
  const result = await service.exploreGroups('luna', undefined, TEN_AM)
  assert.equal(result.totalUnread, 0)
  assert.deepEqual(observer.reads, [])
  await ctx.fiber.dispose()
})

test('live scheduler projection uses actual Job trigger, action, target and next fields', async () => {
  const { ctx } = await createWorld()
  const chat = chatFixture()
  provide(ctx, 'chat', chat)
  provide(ctx, 'chatluna:schedule', {
    list: () => [
      {
        id: 'job',
        status: 'active',
        trigger: { kind: 'cron', cron: '0 10 * * *' },
        action: { kind: 'wake', reason: '看展提醒' },
        target: { identity: { userId: 'opaque-group' } },
        next: TEN_AM + HOUR,
        conversationKey: 'opaque-group'
      }
    ]
  })
  await flushEvents()
  assert.deepEqual((await listLiveScheduleJobs(ctx, 'luna'))[0], {
    id: 'job',
    label: '看展提醒',
    kind: 'cron',
    nextFireAt: TEN_AM + HOUR,
    target: 'opaque-group',
    presetId: 'luna'
  })
  assert.equal((await listLiveScheduleJobs(ctx, 'sora')).length, 0)
  await ctx.fiber.dispose()
})

test('heartbeat telemetry distinguishes idle, failures and sleeping skips', async () => {
  const { ctx, service } = await createWorld({ extract: async () => ({ action: 'idle' }) })
  await service.triggerAutonomous('luna', { now: TEN_AM })
  assert.equal(service.heartbeatLog()[0]!.outcome, 'idle')
  ctx.set(
    'chatluna:extract' as never,
    (async () => {
      throw new Error('offline')
    }) as never
  )
  await service.triggerAutonomous('luna', { now: TEN_AM + HOUR })
  assert.equal(service.heartbeatLog()[0]!.outcome, 'failed')
  const resident = service.residentOf('luna')!
  await storeOf(service).saveCharacter({
    ...resident,
    activityKind: 'sleep',
    sleep: { ...resident.sleep!, state: 'asleep' }
  })
  await service.triggerAutonomous('luna', { now: TEN_AM + 2 * HOUR })
  assert.equal(service.heartbeatLog()[0]!.reason, 'sleeping')
  assert.equal(service.heartbeatLog()[0]!.outcome, 'skipped')
  await ctx.fiber.dispose()
})

test('heartbeat action cooldowns persist and concurrent calls charge only one model slot', async () => {
  let calls = 0
  const { ctx, service } = await createWorld({
    mode: 'autonomous',
    extract: async () => {
      calls++
      await flushEvents()
      return { action: 'check_calendar' }
    }
  })
  const store = storeOf(service)
  const heartbeat = new AutonomousHeartbeat(ctx, store, new ObjectDriverRegistry(ctx))
  const resident = { ...service.residentOf('luna')!, lastChatAt: TEN_AM - 2 * HOUR, lastAutonomousAt: 0 }
  await store.saveCharacter(resident)
  const world = service.currentWorld()!
  await Promise.all([
    heartbeat.runForResident(world, resident, { now: TEN_AM }),
    heartbeat.runForResident(world, resident, { now: TEN_AM })
  ])
  assert.equal(calls, 1)
  assert.equal(service.residentOf('luna')!.dailyLlmCalls, 1)
  const result = await heartbeat.runForResident(world, service.residentOf('luna')!, { now: TEN_AM + 50 * 60_000 })
  assert.equal(result.reason, 'action-cooldown')
  assert.ok(service.residentOf('luna')!.actionCooldowns?.check_calendar)
  await ctx.fiber.dispose()
})

test('heartbeat rumination gate blocks topics repeated on two recent pages', async () => {
  const { ctx, service } = await createWorld({
    extract: async () => ({ action: 'reflect_memory', title: '天文望远镜', queryOrTopic: '天文望远镜' })
  })
  const store = storeOf(service)
  for (let idx = 0; idx < 2; idx++)
    await store.appendEvent({
      id: `repeat${idx}`,
      worldId: service.currentWorld()!.id,
      presetId: 'luna',
      kind: 'memory',
      title: '天文望远镜',
      content: '天文望远镜的探索记录',
      summary: '',
      day: '2026-12-18',
      createdAt: TEN_AM - idx * HOUR
    })
  const result = await service.triggerAutonomous('luna', { now: TEN_AM })
  assert.equal(result.reason, 'rumination')
  assert.equal(service.heartbeatLog()[0]!.outcome, 'blocked_rumination')
  await ctx.fiber.dispose()
})

test('group heartbeat records real unread messages rather than invented model observations', async () => {
  const { ctx, service } = await createWorld({
    extract: async () => ({ action: 'browse_groups', content: '虚构私聊内容', title: '今日见闻' })
  })
  provide(ctx, 'chat', chatFixture())
  provide(ctx, 'chatluna:chat_observer', observerFixture(3))
  await flushEvents()
  const result = await service.triggerAutonomous('luna', { now: TEN_AM })
  assert.ok(result.event?.content.includes('天文望远镜消息'))
  assert.ok(!result.event?.content.includes('虚构私聊'))
  assert.equal(service.residentOf('luna')!.channelCursors?.['opaque-group'], TEN_AM + 3)
  await ctx.fiber.dispose()
})

test('proactive outreach suppresses active chats and honors its independent cooldown', async () => {
  const { ctx, service } = await createWorld({ extract: async () => ({ action: 'check_calendar', salience: 1 }) })
  const chat = chatFixture()
  provide(ctx, 'chat', chat)
  await flushEvents()
  await service.updateSettings({ allowProactiveShare: true, proactiveCooldownMin: 120 })
  await service.triggerAutonomous('luna', { now: TEN_AM })
  assert.equal(chat.wakes.length, 0)
  const resident = service.residentOf('luna')!
  await storeOf(service).saveCharacter({ ...resident, lastChatAt: TEN_AM - HOUR })
  await service.triggerAutonomous('luna', { now: TEN_AM + 10 * 60_000 })
  assert.equal(chat.wakes.length, 1)
  await service.triggerAutonomous('luna', { now: TEN_AM + 20 * 60_000 })
  assert.equal(chat.wakes.length, 1)
  assert.ok(service.residentOf('luna')!.lastProactiveShareAt)
  await ctx.fiber.dispose()
})

test('spatial tool hooks attribute each event to the actual agent and never guess the first resident', async () => {
  const { ctx, service } = await createWorld({ presetIds: ['luna', 'sora'] })
  ctx.emit('chatluna/tool-after', {
    tool: { name: 'web_search' },
    input: { query: 'sora星图' },
    agent: { options: { presetId: 'sora' } }
  } as never)
  ctx.emit('chatluna/tool-after', {
    tool: { name: 'web_search' },
    input: { query: '未知角色' },
    agent: { options: { presetId: 'unknown' } }
  } as never)
  await flushEvents()
  assert.ok(service.timeline({ presetId: 'sora', kind: 'search' }).some((e) => e.content.includes('sora星图')))
  assert.ok(!service.timeline({ presetId: 'luna', kind: 'search' }).length)
  assert.ok(!service.timeline({ search: '未知角色' }).length)
  await ctx.fiber.dispose()
})

test('new world tools refuse impersonation when the calling agent has no world resident', async () => {
  const tools = new Map<string, (args: unknown, call: unknown) => Promise<{ ok: boolean }>>()
  const { ctx, service } = await createWorld({
    tools: {
      list: () => [],
      define: (tool: { name: string; run: (args: unknown, call: unknown) => Promise<{ ok: boolean }> }) => {
        tools.set(tool.name, tool.run)
        return () => {}
      }
    }
  })
  await flushEvents()
  assert.equal(
    (
      await tools.get('world_order_delivery')!(
        { presetId: 'luna', dish: '拉面' },
        { agent: { options: { presetId: 'unknown' } } }
      )
    ).ok,
    false
  )
  assert.ok(!service.residentOf('luna')!.activeDelivery)
  for (const name of [
    'world_calendar',
    'world_use_item',
    'world_gift_resident',
    'world_explore_groups',
    'world_diary',
    'world_move'
  ])
    assert.ok(tools.has(name))
  await ctx.fiber.dispose()
})

test('world look exposes the identifiers needed by item, gift and movement tools', async () => {
  const tools = new Map<string, (args: unknown, call: unknown) => Promise<unknown>>()
  const { ctx, service } = await createWorld({
    presetIds: ['luna', 'sora'],
    tools: {
      list: () => [],
      define: (tool: { name: string; run: (args: unknown, call: unknown) => Promise<unknown> }) => {
        tools.set(tool.name, tool.run)
        return () => {}
      }
    }
  })
  await flushEvents()
  const looked = (await tools.get('world_look')!({}, { agent: { options: { presetId: 'luna' } } })) as {
    roomId: string
    rooms: { id: string }[]
    roommates: { presetId: string }[]
    items: { id: string; ownerPresetId: string }[]
  }
  assert.equal(looked.roomId, service.residentOf('luna')!.currentRoomId)
  assert.equal(looked.rooms.length, service.snapshot().rooms.length)
  assert.equal(looked.roommates[0]!.presetId, 'sora')
  assert.ok(looked.items.length && looked.items.every((item) => !!item.id))
  await ctx.fiber.dispose()
})

test('filtered timelines, analytics and enriched snapshots supply future WebUI data', async () => {
  const { ctx, service } = await createWorld()
  await service.writeDiary('luna', '观星随笔', '今天看到了星座', TEN_AM)
  await service.writeDiary('luna', '读书随笔', '今天读了短篇', TEN_AM + 1000)
  const events = service.timeline({ kind: 'diary', search: '星座', offset: 0, limit: 1 })
  assert.equal(events.length, 1)
  assert.equal(events[0]!.title, '观星随笔')
  assert.equal(service.timeline({ kinds: ['diary'], offset: 1, limit: 1 }).length, 1)
  const snapshot = service.snapshot(TEN_AM + 1000)
  assert.ok(snapshot.calendar.length)
  assert.ok(
    Array.isArray(snapshot.upcomingCalendar) && Array.isArray(snapshot.channels) && Array.isArray(snapshot.heartbeatLog)
  )
  assert.ok(
    snapshot.dayContext?.theme && snapshot.analytics!.diversityScore >= 0 && snapshot.analytics!.diversityScore <= 100
  )
  await ctx.fiber.dispose()
})

test('calendar plans immediately reconcile today and cancellation restores future blocks', async () => {
  const { ctx, service } = await createWorld()
  const entry = await service.upsertCalendar(
    { presetId: 'luna', title: '独家星图练习', kind: 'plan', date: 'today', time: '15:00', endTime: '16:00' },
    TEN_AM
  )
  const today = () => service.snapshot(TEN_AM).schedules.find((record) => record.day === '2026-12-18')!
  assert.ok(today().blocks.some((block) => block.activity === '独家星图练习'))
  await service.upsertCalendar({ id: entry.id, title: '独家手账练习', time: '16:00', endTime: '17:00' }, TEN_AM)
  assert.ok(!today().blocks.some((block) => block.activity === '独家星图练习'))
  assert.ok(today().blocks.some((block) => block.activity === '独家手账练习'))
  await service.deleteCalendar(entry.id, TEN_AM)
  assert.ok(!today().blocks.some((block) => block.activity === '独家手账练习'))
  clockSpan(today().blocks)
  await ctx.fiber.dispose()
})

test('weekly calendar plans are honored beyond their anchor date', async () => {
  const { ctx, service } = await createWorld()
  await service.upsertCalendar(
    {
      presetId: 'luna',
      title: '每周望远镜练习',
      kind: 'plan',
      date: '2026-12-18',
      time: '15:00',
      endTime: '16:00',
      recurrence: 'weekly'
    },
    TEN_AM
  )
  await service.tick(TEN_AM + 7 * 24 * HOUR, { allowAutonomous: false, allowSocialLlm: false })
  const record = service.snapshot().schedules.find((record) => record.day === '2026-12-25')!
  assert.ok(record.blocks.some((block) => block.activity === '每周望远镜练习'))
  await ctx.fiber.dispose()
})

test('progressing a thread preserves all twelve stored threads', async () => {
  const { ctx, service } = await createWorld()
  for (let idx = 0; idx < 12; idx++) await service.upsertThread('luna', { title: `计划${idx}`, progress: 20 }, TEN_AM)
  await service.progressThread('luna', TEN_AM)
  assert.equal(service.threads('luna').length, 12)
  await ctx.fiber.dispose()
})

test('observed group pulses coalesce without exposing private or message content', async () => {
  const { ctx, service } = await createWorld()
  provide(ctx, 'chat', chatFixture())
  await flushEvents()
  const send = (conversationKey: string, time: number, self = false) =>
    ctx.emit('chatluna/observed-settled', {
      conversationKey,
      message: { time, self, content: '不可复制的私密正文' }
    } as never)
  send('opaque-private', TEN_AM)
  send('opaque-group', TEN_AM)
  send('opaque-group', TEN_AM + 1000)
  send('opaque-group', TEN_AM + HOUR, true)
  await flushEvents()
  assert.equal(service.timeline({ kind: 'channel_pulse' }).length, 1)
  assert.equal(service.timeline({ search: '不可复制的私密正文' }).length, 0)
  await service.updateSettings({ allowGroupObserver: false })
  send('opaque-group', TEN_AM + 2 * HOUR)
  await flushEvents()
  assert.equal(service.timeline({ kind: 'channel_pulse' }).length, 1)
  await ctx.fiber.dispose()
})

test('schedule firing, status changes, mute and channel deletion update the bound resident', async () => {
  const { ctx, service } = await createWorld({ presetIds: ['luna', 'sora'] })
  provide(ctx, 'chat', chatFixture())
  await flushEvents()
  ctx.emit('chatluna/schedule-fire', {
    job: { id: 'job', conversationKey: 'other-group', action: { kind: 'wake', reason: '天文展提醒' } },
    cause: 'trigger'
  } as never)
  ctx.emit('chatluna-character/status-change', {
    conversationKey: 'other-group',
    scope: 'channel',
    subject: 'other-group',
    key: 'mood',
    value: '期待'
  } as never)
  ctx.emit('chatluna-character/mute', { conversationKey: 'other-group', until: Date.now() + HOUR } as never)
  await flushEvents()
  assert.equal(service.timeline({ presetId: 'sora', kind: 'schedule_fire' }).length, 1)
  assert.equal(service.timeline({ presetId: 'luna', kind: 'schedule_fire' }).length, 0)
  assert.equal(service.residentOf('sora')!.mood, '期待')
  assert.equal(service.residentOf('sora')!.muted, true)
  await storeOf(service).saveCharacter({ ...service.residentOf('sora')!, channelCursors: { 'other-group': TEN_AM } })
  ctx.emit('chat/conversation-deleted', { conversationKey: 'other-group' } as never)
  await flushEvents()
  assert.equal(service.residentOf('sora')!.channelCursors?.['other-group'], undefined)
  await ctx.fiber.dispose()
})

test('live mute suppresses a non-forced heartbeat before the model is called', async () => {
  let calls = 0
  const { ctx, service } = await createWorld({
    mode: 'autonomous',
    extract: async () => {
      calls++
      return { action: 'check_calendar' }
    }
  })
  provide(ctx, 'chat', chatFixture())
  provide(ctx, 'chatluna:character', { muteUntil: () => TEN_AM + HOUR })
  const resident = { ...service.residentOf('luna')!, lastChatAt: TEN_AM - HOUR }
  await storeOf(service).saveCharacter(resident)
  const heartbeat = new AutonomousHeartbeat(ctx, storeOf(service), new ObjectDriverRegistry(ctx))
  const result = await heartbeat.runForResident(service.currentWorld()!, resident, { now: TEN_AM })
  assert.equal(result.reason, 'muted')
  assert.equal(calls, 0)
  await ctx.fiber.dispose()
})

test('group paging consumes tied timestamps and ignores empty rich messages', async () => {
  const { ctx, service } = await createWorld()
  provide(ctx, 'chat', chatFixture())
  provide(ctx, 'chatluna:chat_observer', {
    recent: () => [
      ...Array.from({ length: 20 }, () => ({ time: TEN_AM, content: [] })),
      ...Array.from({ length: 21 }, (_, idx) => ({ time: TEN_AM + 1, content: `同一时间的消息${idx}`, name: '群友' }))
    ]
  })
  const first = await service.exploreGroups('luna', undefined, TEN_AM)
  const second = await service.exploreGroups('luna', undefined, TEN_AM)
  assert.equal(first.totalUnread, 21)
  assert.equal(second.totalUnread, 0)
  await ctx.fiber.dispose()
})

test('session fallback uses entry timestamps and consumes the oldest unread page', async () => {
  const { ctx, service } = await createWorld()
  provide(ctx, 'chat', chatFixture())
  const reads: string[] = []
  provide(ctx, 'sessions', {
    async view(key: string) {
      reads.push(key)
      return {
        length: 40,
        async read(options: { from: number; before: number }) {
          return Array.from({ length: 40 }, (_, idx) => ({
            kind: 'message',
            n: idx,
            time: TEN_AM + idx + 1,
            message: { content: `历史消息${idx}` }
          })).slice(options.from, options.before)
        }
      }
    }
  })
  const first = await service.exploreGroups('luna', undefined, TEN_AM)
  const second = await service.exploreGroups('luna', undefined, TEN_AM)
  const third = await service.exploreGroups('luna', undefined, TEN_AM)
  assert.deepEqual([first.totalUnread, second.totalUnread, third.totalUnread], [16, 16, 8])
  assert.ok(!reads.includes('opaque-private'))
  await ctx.fiber.dispose()
})

test('WebUI novelty and heartbeat settings round-trip with bounded schema fields', async () => {
  const { ctx, service } = await createWorld()
  const form = settingsToFormValue(service.currentWorld()!.settings)
  assert.equal(form.allowDreams, true)
  assert.equal(form.calendarLeadDays, 5)
  const patch = formValueToSettingsPatch({
    ...form,
    antiRepetitionWindowDays: 99,
    proactiveCooldownMin: -5,
    allowGroupObserver: false
  })
  assert.equal(patch.antiRepetitionWindowDays, 14)
  assert.equal(patch.proactiveCooldownMin, 10)
  assert.equal(patch.allowGroupObserver, false)
  const document = JSON.stringify(buildWorldSettingsSchema([], []))
  for (const field of [
    'allowDreams',
    'allowGroupObserver',
    'antiRepetitionWindowDays',
    'calendarLeadDays',
    'proactiveCooldownMin'
  ])
    assert.ok(document.includes(field))
  await ctx.fiber.dispose()
})
