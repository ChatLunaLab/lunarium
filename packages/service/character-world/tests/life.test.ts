import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Context } from 'cordis'
import { installNamespace } from 'chatluna/namespace'
import Database from '@cordisjs/database'
import Sqlite from '@cordisjs/database-sqlite'
import Fs from '@cordisjs/fs'
import NodeFs from '@cordisjs/fs-node'
import { WorldStore } from '../src/database'
import {
  addDaysToKey,
  CharacterWorldService,
  generateDeterministicBlocks,
  hasUmbrella,
  healIllness,
  maybeCatchCold,
  PANTRY_FULL,
  pantryOf,
  pantryState,
  pickOutfit,
  pickTellable,
  quarrels,
  summarizeWeek,
  trackSleep,
  wearing,
  weekKeyOf,
  type WorldCharacter,
  type WorldEvent,
  type WorldMode
} from '../src/index'

const HOUR = 3_600_000
/** A Friday. */
const TEN_AM = new Date(2026, 11, 18, 10, 0).getTime()

async function createWorld(
  options: { mode?: WorldMode; extract?: (schema: unknown, input: { prompt: string }) => unknown } = {}
) {
  const ctx = installNamespace(new Context())
  const service = new CharacterWorldService(ctx, {
    defaultMode: 'deterministic',
    tickMinutes: 60,
    idleFreezeDays: 3,
    dailyLlmBudget: 6,
    model: '@chat',
    smallModel: '@small'
  })
  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['luna', 'sora'],
    useLlm: false,
    mode: options.mode ?? 'deterministic'
  })
  await service.commitDraft(draft, TEN_AM)
  if (options.extract) {
    ctx.provide('chatluna:extract' as never)
    ctx.set('chatluna:extract' as never, options.extract as never)
  }
  const store = (service as unknown as { store: WorldStore }).store
  // Moving in can already start a quarrel; each test sets up its own.
  for (const rel of [...store.relations.values()]) await store.saveRelation({ ...rel, conflict: undefined })
  const patch = (id: string, change: Partial<WorldCharacter>) =>
    store.saveCharacter({ ...service.residentOf(id)!, ...change })
  return { ctx, service, store, patch }
}

const event = (over: Partial<WorldEvent>): WorldEvent => ({
  id: 'evt_x',
  worldId: 'w',
  presetId: 'luna',
  kind: 'discovery',
  title: '带回「贝壳」',
  content: '',
  summary: '带回了贝壳',
  day: '2026-12-18',
  createdAt: TEN_AM,
  ...over
})

test('sleep debt is judged per whole day, tolerates a slightly short night and is paid back', () => {
  let life = trackSleep({}, 450, '2026-12-18', true, 30)
  assert.equal(life.sleptMin, undefined, 'a partly observed day is not judged')
  life = trackSleep(life, 450, '2026-12-19', true, 30)
  assert.equal(life.sleepDebtMin, undefined)
  life = trackSleep(life, 450, '2026-12-19', true, 170)
  life = trackSleep(life, 450, '2026-12-20', false, 30)
  assert.equal(life.sleepDebtMin, 250)
  life = trackSleep(life, 450, '2026-12-20', true, 420)
  life = trackSleep(life, 450, '2026-12-21', true, 600)
  assert.equal(life.sleepDebtMin, 175, '30 minutes short is a normal night')
  life = trackSleep(life, 450, '2026-12-22', false, 30)
  assert.equal(life.sleepDebtMin, 0)
  assert.equal(trackSleep(life, 450, '2026-12-28', false, 30).sleptMin, undefined, 'a gap starts over')
})

test('only rain without an umbrella causes a cold, and sleeping speeds recovery', () => {
  const catches = (life: Parameters<typeof maybeCatchCold>[0], over = {}) =>
    Array.from({ length: 400 }, (_, seed) =>
      maybeCatchCold(life, { seed, weather: 'rainy', hasUmbrella: false, now: TEN_AM, ...over })
    ).filter(Boolean).length
  assert.ok(catches({}) > 60 && catches({}) < 140)
  assert.ok(catches({ sleepDebtMin: 200 }) > catches({}))
  assert.equal(catches({}, { weather: 'sunny' }), 0)
  assert.equal(catches({}, { hasUmbrella: true }), 0)
  assert.equal(catches({ recoveredAt: TEN_AM - 24 * HOUR }), 0)

  const sick = { illness: { label: '着凉感冒', cause: '', since: TEN_AM, recoversAt: TEN_AM + 10 * HOUR } }
  assert.ok(healIllness(sick, TEN_AM + 5 * HOUR, false, 300).illness)
  assert.equal(healIllness(sick, TEN_AM + 5 * HOUR, true, 300).illness, undefined)
  assert.equal(hasUmbrella([{ ownerPresetId: 'luna', name: '折叠伞', tags: [] } as never], 'luna'), true)
})

test('outfits follow the wardrobe, weather and occasion, change daily and give way to sleepwear', async () => {
  const base = { season: 'winter', weather: 'rainy', celebrating: false, day: '2026-12-18', seed: 7 } as const
  assert.equal(pickOutfit(base).label, '防水外套配短靴')
  const wardrobe = [
    { label: '校服', tags: ['winter'] },
    { label: '礼服', tags: ['celebration'] },
    { label: '泳衣', tags: ['summer'] }
  ]
  assert.equal(pickOutfit({ ...base, wardrobe }).label, '校服')
  assert.equal(pickOutfit({ ...base, wardrobe, celebrating: true }).label, '礼服')

  const { ctx, service, patch } = await createWorld()
  assert.equal(service.residentOf('luna')!.life?.outfit?.day, '2026-12-18')
  await service.wearOutfit('luna', '红色斗篷')
  assert.equal(service.lifeContext('luna')?.wearing, '红色斗篷')
  await patch('luna', { activityKind: 'sleep' })
  assert.equal(wearing(service.residentOf('luna')!), '舒服的睡衣')
  await service.saveWardrobe('luna', '校服', ['Winter', 'winter', ' '])
  assert.deepEqual(service.residentOf('luna')!.life?.wardrobe, [{ label: '校服', tags: ['winter'] }])
  await assert.rejects(service.removeFromWardrobe('luna', '不存在'))
  await ctx.fiber.dispose()
})

test('cooking uses up the kitchen, an empty one cannot be cooked in, and an outing restocks it', async () => {
  const { ctx, service, store, patch } = await createWorld()
  const kitchen = () => [...store.objects.values()].find((obj) => pantryOf(obj) !== undefined)!
  const world = service.currentWorld()!
  const simulator = (service as unknown as { simulator: import('../src/simulator').WorldSimulator }).simulator
  // Only the kitchen and the door are left, so the choice is between eating in and going out.
  for (const obj of [...store.objects.values()])
    if (obj.id !== kitchen().id && obj.pluginKind !== 'door') await store.deleteObject(obj.id)
  const step = async (hunger: number) => {
    await patch('luna', { needs: { ...service.residentOf('luna')!.needs, hunger }, recentAffordanceIds: [] })
    return simulator.stepSingleResident(world, service.residentOf('luna')!, TEN_AM + 2 * HOUR, { forceStep: true })
  }
  await step(5)
  const left = pantryOf(kitchen())!
  assert.ok(left < PANTRY_FULL, `servings should drop, left ${left}`)
  assert.equal(kitchen().state['fridgeSummary'], pantryState(left).fridgeSummary)

  await store.saveObject({ ...kitchen(), state: { ...kitchen().state, ...pantryState(0) } })
  const out = await step(5)
  assert.equal(out.activityKind, 'outing')
  assert.match(out.activityDetail!, /买了些菜/)
  assert.equal(pantryOf(kitchen()), PANTRY_FULL)
  await ctx.fiber.dispose()
})

test('a busy phase shapes the days it covers and nothing else', async () => {
  const { ctx, service } = await createWorld()
  const today = weekKeyOf('2026-12-18') && service.snapshot().dayContext!.day
  const phase = await service.startPhase('luna', { title: '期末考试周', toDay: '+3d', focus: 'busy' })
  assert.deepEqual([phase.fromDay, phase.toDay], [today, addDaysToKey(today, 3)])
  const plan = (day: string) =>
    generateDeterministicBlocks(service.currentWorld()!, service.residentOf('luna')!, day, []).map((b) => b.activity)
  assert.ok(plan(addDaysToKey(today, 1)).includes('期末考试周'))
  assert.ok(!plan(addDaysToKey(today, 4)).includes('期末考试周'))
  assert.match(service.lifeContext('luna')!.phases[0]!, /第 1\/4 天/)
  await assert.rejects(service.startPhase('luna', { title: '倒着走', fromDay: '+3d', toDay: '+1d' }))
  await service.endPhase('luna', phase.id)
  assert.deepEqual(service.lifeContext('luna')!.phases, [])
  await ctx.fiber.dispose()
})

test('an invitation lands on both schedules or neither, and the date is kept once', async () => {
  const { ctx, service, store } = await createWorld()
  const invite = (at: string, activity: string) => service.planTogether('luna', 'sora', { at, activity }, TEN_AM)
  assert.equal((await invite('03:00-04:00', '看流星')).ok, false, 'the guest is asleep')
  assert.equal((await invite('tomorrow 03:00-04:00', '看流星')).ok, false)
  await service.applyPlan('sora', { at: '20:00-21:00', activity: '打排位', source: 'chat' }, TEN_AM)
  const refused = await invite('20:30-21:30', '看电影')
  assert.equal(refused.ok, false)
  assert.match(refused.message, /打排位/)
  assert.ok(!service.activeBlockOf('luna', TEN_AM + 10.6 * HOUR)?.current.companion)

  const agreed = await invite('15:00-17:00', '拼模型')
  assert.equal(agreed.ok, true, agreed.message)
  assert.equal(service.activeBlockOf('luna', TEN_AM + 6 * HOUR)!.current.companion, 'sora')
  assert.equal(service.activeBlockOf('sora', TEN_AM + 6 * HOUR)!.current.companion, 'luna')
  assert.equal((await invite('tomorrow 15:00-16:00', '逛书店')).ok, true)

  // They ran into each other a moment ago; the date still happens.
  const key = store.relationKey(service.currentWorld()!.id, 'luna', 'sora')
  await store.saveRelation({
    ...store.relations.get(key)!,
    lastInteractionAt: TEN_AM + 4.9 * HOUR,
    conflict: undefined
  })
  for (const minutes of [310, 340, 370]) await service.tick(TEN_AM + minutes * 60_000)
  const kept = store.events.filter((evt) => evt.kind === 'social' && evt.content.includes('按约好的时间'))
  assert.equal(kept.length, 1)
  assert.equal(service.residentOf('luna')!.activity, '拼模型')

  await service.tick(TEN_AM + 21 * HOUR)
  assert.equal(
    service.activeBlockOf('sora', TEN_AM + 29.5 * HOUR)!.current.companion,
    'luna',
    'survives into the next day'
  )
  await ctx.fiber.dispose()
})

test('a quarrel stops invitations and visits until a present or time settles it', async () => {
  const { ctx, service, store } = await createWorld()
  const luna = service.residentOf('luna')!
  const worn = { ...luna, needs: { ...luna.needs, mood: 10 } }
  const count = (a: WorldCharacter, b: WorldCharacter) =>
    Array.from({ length: 1000 }, (_, seed) => quarrels(a, b, seed)).filter(Boolean).length
  assert.ok(count(worn, worn) > count(luna, luna) * 3)

  const key = store.relationKey(service.currentWorld()!.id, 'luna', 'sora')
  const before = store.relations.get(key)!.affinity
  await store.saveRelation({ ...store.relations.get(key)!, conflict: { since: TEN_AM, reason: '最后一份布丁' } })
  assert.deepEqual(service.quarrelsOf('sora'), ['luna'])
  assert.match(
    (await service.planTogether('luna', 'sora', { at: '15:00-16:00', activity: '散步' }, TEN_AM)).message,
    /布丁/
  )

  const gift = await service.giftItem({ presetId: 'luna', name: '布丁' })
  await service.transferItem('luna', 'sora', gift.id, TEN_AM)
  assert.equal(store.relations.get(key)!.conflict, undefined)
  assert.equal(store.relations.get(key)!.affinity, before + 5)
  assert.ok(store.events.some((evt) => evt.title.includes('和好了')))
  await ctx.fiber.dispose()
})

test('only harmless first-hand news is retold, once per listener', () => {
  const diary = event({ id: 'a', kind: 'diary' })
  const chat = event({ id: 'b', kind: 'group_lurk' })
  const gift = event({ id: 'c', kind: 'gift' })
  const found = event({ id: 'd' })
  const heard = event({ id: 'e', kind: 'hearsay', presetId: 'sora', meta: { sourceId: 'd' } })
  assert.equal(pickTellable([diary, chat, gift, found], 'luna', 'sora', TEN_AM)?.id, 'd')
  assert.equal(pickTellable([heard, found], 'luna', 'sora', TEN_AM), undefined)
  assert.equal(pickTellable([heard, found], 'luna', 'mika', TEN_AM)?.id, 'd')
  assert.equal(pickTellable([heard], 'sora', 'mika', TEN_AM), undefined, 'hearsay is not passed on again')
  assert.equal(pickTellable([found], 'luna', 'sora', TEN_AM + 49 * HOUR), undefined)
})

test('one recap per finished week; its insights reach planning and a failing model falls back', async () => {
  assert.deepEqual(['2026-12-14', '2026-12-20', '2026-12-21'].map(weekKeyOf), [
    '2026-12-14',
    '2026-12-14',
    '2026-12-21'
  ])
  assert.match(summarizeWeek([event({}), event({ id: 'y' })]).content, /出门带回小物 2 次/)

  const prompts: string[] = []
  let broken = false
  const { ctx, service, store, patch } = await createWorld({
    mode: 'hybrid',
    extract: async (_schema, input) => {
      prompts.push(input.prompt)
      if (input.prompt.startsWith('Character:') && !broken)
        return { recap: '这周很充实。', insights: ['想再去一次海边'] }
      throw new Error('offline')
    }
  })
  await service.tick(TEN_AM + HOUR)
  assert.equal(store.events.filter((evt) => evt.kind === 'recap').length, 0, 'nothing to look back on yet')
  await store.appendEvent(event({ worldId: service.currentWorld()!.id }))
  const monday = new Date(2026, 11, 21, 12, 0).getTime()
  for (const id of ['luna', 'sora']) await patch(id, { lastChatAt: monday })
  await service.tick(monday)
  await service.tick(monday + HOUR)
  const recaps = () => store.events.filter((evt) => evt.kind === 'recap' && evt.presetId === 'luna')
  assert.equal(recaps().length, 1)
  assert.equal(recaps()[0]!.content, '这周很充实。')
  await service.regenerateSchedule('luna', true, monday + HOUR)
  assert.ok(prompts.at(-1)!.includes('想再去一次海边'))

  broken = true
  const next = monday + 7 * 24 * HOUR
  for (const id of ['luna', 'sora']) await patch(id, { lastChatAt: next, lastTickAt: next - HOUR })
  await store.appendEvent(
    event({ id: 'z', worldId: service.currentWorld()!.id, day: '2026-12-23', createdAt: next - 5 * 24 * HOUR })
  )
  await service.tick(next)
  assert.equal(recaps().length, 2)
  assert.match(recaps()[0]!.content, /出门带回小物/)
  await ctx.fiber.dispose()
})

test('condition survives a restart on real SQLite, and cleared fields stay cleared', async () => {
  const ctx = installNamespace(new Context())
  await ctx.use(Fs, { baseUrl: 'file:///' })
  await ctx.use(NodeFs)
  await ctx.use(Database)
  await ctx.use(Sqlite, { path: ':memory:' })
  const service = new CharacterWorldService(ctx, {
    defaultMode: 'deterministic',
    tickMinutes: 60,
    idleFreezeDays: 3,
    dailyLlmBudget: 6,
    model: '@chat',
    smallModel: '@small'
  })
  const draft = await service.generateDraft({
    template: 'shared_apartment',
    presetIds: ['luna', 'sora'],
    useLlm: false,
    mode: 'deterministic'
  })
  await service.commitDraft(draft, TEN_AM)
  const store = (service as unknown as { store: WorldStore }).store
  const reload = async () => {
    const fresh = new WorldStore(ctx)
    await fresh.load()
    return fresh
  }
  const key = store.relationKey(service.currentWorld()!.id, 'luna', 'sora')
  await service.wearOutfit('luna', '红色斗篷')
  await store.saveRelation({ ...store.relations.get(key)!, conflict: { since: TEN_AM, reason: '布丁' } })
  await service.orderDelivery({ presetId: 'luna', dish: '拉面', now: TEN_AM })
  const saved = await reload()
  assert.equal(saved.characters.get('luna')!.life?.outfit?.label, '红色斗篷')
  assert.equal(saved.relations.get(key)!.conflict?.reason, '布丁')
  assert.equal(saved.characters.get('luna')!.activeDelivery?.dish, '拉面')

  await store.saveRelation({ ...store.relations.get(key)!, conflict: undefined })
  await store.saveCharacter({ ...store.characters.get('luna')!, activeDelivery: undefined, currentObjectId: undefined })
  const cleared = await reload()
  assert.equal(cleared.relations.get(key)!.conflict, undefined)
  assert.equal(cleared.characters.get('luna')!.activeDelivery, undefined)
  assert.equal(cleared.characters.get('luna')!.currentObjectId, undefined)

  for (let i = 0; i < 410; i += 1)
    await store.appendEvent(event({ id: `bulk_${i}`, worldId: store.world!.id, createdAt: TEN_AM + i }))
  assert.equal((await store.eventsBetween(TEN_AM, TEN_AM + 410)).filter((e) => e.id.startsWith('bulk_')).length, 410)
  await store.pruneOldEvents(TEN_AM + 40 * 24 * HOUR)
  assert.ok(
    (await store.eventsBetween(TEN_AM, TEN_AM + 410)).some((e) => e.id === 'bulk_0'),
    'discoveries are kept'
  )
  await ctx.fiber.dispose()
})

test('a plan that runs past bedtime leaves the resident short of sleep the next day', async () => {
  const { ctx, service } = await createWorld()
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime()
  const live = async (from: number, to: number) => {
    for (let now = from; now <= to; now += HOUR / 2) await service.tick(now)
  }
  await live(TEN_AM, at(19, 12))
  await service.applyPlan('luna', { at: '23:00-05:00', activity: '通宵打游戏', source: 'chat' }, at(19, 12))
  await live(at(19, 12), at(20, 12))
  assert.ok(service.lifeContext('luna', at(20, 12))!.sleepDebtMin >= 240)
  assert.equal(service.lifeContext('sora', at(20, 12))!.sleepDebtMin, 0)
  await ctx.fiber.dispose()
})

test('chat tools act on the caller, and the turn notice shows their condition', async () => {
  type Run = (args: Record<string, unknown>, call: unknown) => Promise<Record<string, unknown>>
  const tools = new Map<string, Run>()
  const { ctx, service, store, patch } = await createWorld()
  const provide = (name: string, value: unknown) => {
    ctx.provide(name as never)
    ctx.set(name as never, value as never)
  }
  let mount: ((scope: Context, config: unknown) => void) | undefined
  provide('tools', {
    list: () => [],
    define: (tool: { name: string; run: Run }) => (tools.set(tool.name, tool.run), () => {})
  })
  provide('chatluna:character', { allowTool: () => {}, variable: () => {} })
  provide('engines', {
    presetOf: () => 'luna',
    extend: (_id: string, extension: { apply: typeof mount }) => (mount = extension.apply)
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const asLuna = { agent: { options: { presetId: 'luna' } } }
  assert.equal((await tools.get('world_outfit')!({ action: 'wear', outfit: '红色斗篷', tags: [] }, asLuna))['ok'], true)
  assert.equal((await tools.get('world_phase')!({ action: 'start', title: '旅行', to: '+2d' }, asLuna))['ok'], true)
  const invited = await tools.get('world_invite')!(
    { recipientPresetId: 'sora', at: '+2d 15:00-16:00', activity: '拼模型', kind: 'free' },
    asLuna
  )
  assert.equal(invited['ok'], true, String(invited['message']))
  assert.equal(service.residentOf('sora')!.life?.phases, undefined)

  const illness = { label: '着凉感冒', cause: '', since: 0, recoversAt: Number.MAX_SAFE_INTEGER }
  await patch('luna', {
    activityKind: 'free',
    sleep: undefined,
    life: { ...service.residentOf('luna')!.life, illness, sleepDebtMin: 180 }
  })
  const key = store.relationKey(service.currentWorld()!.id, 'luna', 'sora')
  await store.saveRelation({ ...store.relations.get(key)!, conflict: { since: 0, reason: '布丁' } })
  const scope = ctx.extend({ [Symbol.for('chatluna.agent')]: asLuna.agent } as never)
  mount!(scope, { enabled: true, injectLogs: true, logLimit: 3, directTriggers: [] })
  const turn = { now: Date.now(), input: [], data: { sections: [] as string[] } }
  await (ctx as unknown as { parallel(name: string, turn: unknown): Promise<void> }).parallel('character/prepare', turn)
  const notice = turn.data.sections.join('\n')
  for (const part of [
    'wearing="红色斗篷"',
    'health="着凉感冒"',
    'short_of_sleep="3.0h"',
    'phase="旅行',
    'upset_with="'
  ])
    assert.ok(notice.includes(part), `${part} missing from ${notice}`)
  await ctx.fiber.dispose()
})
