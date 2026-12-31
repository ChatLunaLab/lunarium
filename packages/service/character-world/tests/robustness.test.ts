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
