import { addDaysToKey, diffDaysBetween } from './calendar'
import { createRng } from './needs'
import type { ResidentLife, WorldPromise, WorldSkillId, WorldWish } from './types'

const DAY_MS = 24 * 3_600_000

// ── Skills ──────────────────────────────────────────────────────────────────

const SKILL_LABELS: Record<WorldSkillId, string> = {
  cooking: '做饭',
  drawing: '画画',
  writing: '写作',
  music: '唱歌',
  study: '专注学习'
}
const SKILL_OF_AFFORDANCE: Readonly<Record<string, WorldSkillId>> = {
  cook_meal: 'cooking',
  sketch_art: 'drawing',
  write_diary_entry: 'writing',
  hum_music: 'music',
  focused_study: 'study'
}
/** Days of practice each level takes; a skill counts at most once a day. */
const LEVELS = [3, 8, 16, 30] as const
const LEVEL_LABELS = ['刚上手', '有点心得', '拿手', '很有一套', '行家'] as const

export function skillOf(affordanceId: string): WorldSkillId | undefined {
  return SKILL_OF_AFFORDANCE[affordanceId]
}

export function skillLevel(life: ResidentLife, skill: WorldSkillId): number {
  const days = life.skills?.[skill] ?? 0
  return LEVELS.filter((needed) => days >= needed).length
}

export function describeSkill(life: ResidentLife, skill: WorldSkillId): string {
  const level = skillLevel(life, skill)
  return level === 0 ? SKILL_LABELS[skill] : `${SKILL_LABELS[skill]}（${LEVEL_LABELS[level]}）`
}

/** Skills past the first level, best first. */
export function knownSkills(life: ResidentLife): { id: WorldSkillId; label: string }[] {
  return (Object.keys(SKILL_LABELS) as WorldSkillId[])
    .filter((skill) => skillLevel(life, skill) > 0)
    .sort((a, b) => (life.skills?.[b] ?? 0) - (life.skills?.[a] ?? 0))
    .map((skill) => ({ id: skill, label: describeSkill(life, skill) }))
}

export function practise(life: ResidentLife, skill: WorldSkillId, day: string): { life: ResidentLife; up: boolean } {
  const today = life.practised?.day === day ? life.practised.skills : []
  if (today.includes(skill)) return { life, up: false }
  const next: ResidentLife = {
    ...life,
    skills: { ...life.skills, [skill]: (life.skills?.[skill] ?? 0) + 1 },
    practised: { day, skills: [...today, skill] }
  }
  return { life: next, up: skillLevel(next, skill) > skillLevel(life, skill) }
}

// ── Pocket money & wishes ───────────────────────────────────────────────────

export const TAKEOUT_COST = 18
const STARTING_COINS = 40
const DAILY_ALLOWANCE = 25
const MAX_COINS = 400
export const MAX_WISH_PRICE = 300

const WISHES: readonly { name: string; price: number; tags: readonly string[] }[] = [
  { name: '暖黄色小夜灯', price: 70, tags: ['cozy', 'quiet'] },
  { name: '一套新颜料', price: 95, tags: ['art', 'draw'] },
  { name: '手冲咖啡壶', price: 110, tags: ['coffee', 'tea'] },
  { name: '毛茸茸的靠垫', price: 60, tags: ['cozy', 'rest'] },
  { name: '拼图一千片', price: 80, tags: ['casual', 'quiet'] },
  { name: '小音箱', price: 130, tags: ['music', 'lofi'] },
  { name: '想看很久的画集', price: 100, tags: ['art', 'books', 'reading'] }
]

export function coinsOf(life: ResidentLife): number {
  return life.coins ?? STARTING_COINS
}

export function spend(life: ResidentLife, coins: number): ResidentLife {
  return { ...life, coins: Math.max(0, coinsOf(life) - coins) }
}

/** Pays for each day since the last one, but a long absence does not make anyone rich. */
export function payAllowance(life: ResidentLife, day: string): ResidentLife {
  if (life.allowanceDay === undefined) return { ...life, coins: coinsOf(life), allowanceDay: day }
  const days = Math.max(0, Math.min(3, diffDaysBetween(life.allowanceDay, day)))
  return { ...life, coins: Math.min(MAX_COINS, coinsOf(life) + days * DAILY_ALLOWANCE), allowanceDay: day }
}

/** Someone who caught a cold in the rain wants an umbrella; otherwise something they do not own yet. */
export function pickWish(input: {
  owned: readonly string[]
  needsUmbrella: boolean
  day: string
  seed: number
}): WorldWish | undefined {
  if (input.needsUmbrella) return { name: '折叠伞', price: 45, tags: ['umbrella'], since: input.day, source: 'auto' }
  const pool = WISHES.filter((wish) => !input.owned.includes(wish.name))
  const wish = pool[Math.floor(createRng(input.seed)() * pool.length)]
  return wish && { ...wish, since: input.day, source: 'auto' }
}

// ── Promises & contact ──────────────────────────────────────────────────────

export const MAX_PROMISES = 20
const MAX_CONTACTS = 40
/** Silence shorter than this is just daily life. */
export const MISS_AFTER_MS = 2 * DAY_MS
const FORGET_DATED_DAYS = 7
const FORGET_UNDATED_MS = 45 * DAY_MS

export function openPromises(promises: readonly WorldPromise[] | undefined, day: string, now: number): WorldPromise[] {
  return (promises ?? []).filter((promise) =>
    promise.due ? addDaysToKey(promise.due, FORGET_DATED_DAYS) >= day : now - promise.createdAt < FORGET_UNDATED_MS
  )
}

/** What is worth keeping in mind in one conversation. Promises never leave the conversation they were made in. */
export function promisesDue(
  promises: readonly WorldPromise[] | undefined,
  conversationKey: string,
  day: string,
  now: number
): WorldPromise[] {
  return openPromises(promises, day, now)
    .filter((promise) => promise.conversationKey === conversationKey)
    .filter((promise) => !promise.due || diffDaysBetween(day, promise.due) <= 3)
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || b.createdAt - a.createdAt)
    .slice(0, 3)
}

export function describeDue(due: string | undefined, day: string): string {
  if (!due) return '没说哪天'
  const away = diffDaysBetween(day, due)
  if (away === 0) return '今天'
  if (away === 1) return '明天'
  return away > 0 ? `${away} 天后` : `${-away} 天前`
}

export function rememberContact(life: ResidentLife, conversationKey: string, now: number): ResidentLife {
  const contacts = Object.entries({ ...life.contacts, [conversationKey]: now })
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_CONTACTS)
  return { ...life, contacts: Object.fromEntries(contacts) }
}

// ── Relationships ───────────────────────────────────────────────────────────

const DRIFT_AFTER_MS = 3 * DAY_MS
const DRIFT_FLOOR = 45

/** The closer two people are, the less one more pleasant chat adds. Losses count in full. */
export function affinityAfter(affinity: number, delta: number): number {
  const room = (100 - affinity) / 100
  const next = affinity + (delta > 0 ? delta * room * room : delta)
  return Math.round(Math.max(0, Math.min(100, next)) * 100) / 100
}

/** Friends who stop seeing each other slowly grow apart, but not into strangers. */
export function driftApart(affinity: number, lastInteractionAt: number, now: number, days: number): number {
  if (now - lastInteractionAt < DRIFT_AFTER_MS || affinity <= DRIFT_FLOOR) return affinity
  return Math.max(DRIFT_FLOOR, affinity - days)
}

export function relationLabelOf(affinity: number): string {
  if (affinity >= 85) return '挚友'
  if (affinity >= 70) return '默契室友'
  if (affinity >= 50) return '熟悉伙伴'
  if (affinity >= 30) return '点头之交'
  return '略显生疏'
}
