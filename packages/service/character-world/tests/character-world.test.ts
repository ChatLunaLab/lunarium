import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Context } from 'cordis'
import {
  CharacterWorldService,
  type CharacterWorldServiceConfig,
  decayNeeds,
  defaultNeeds,
  deriveMoodLabel,
  upsertThought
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
  const ctx = new Context()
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
