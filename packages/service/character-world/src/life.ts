import { addDaysToKey, diffDaysBetween, parseDayKey } from './calendar'
import { applyNeedEffects, clampNeed, createRng, normalizeSleepInfo } from './needs'
import { parseWindow } from '@chatluna/character'
import type {
  ResidentLife,
  SeasonKind,
  WeatherKind,
  WorldCharacter,
  WorldEvent,
  WorldIllness,
  WorldItem,
  WorldLifePhase,
  WorldNeeds,
  WorldObject,
  WorldOutfit,
  WorldWardrobeEntry
} from './types'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

export const MAX_PHASES = 6
export const MAX_WARDROBE = 24

export function lifeOf(char: WorldCharacter): ResidentLife {
  return char.life ?? {}
}

// ── Sleep debt ──────────────────────────────────────────────────────────────

const DEFAULT_SLEEP_TARGET_MIN = 450
const MAX_SLEEP_DEBT_MIN = 720
/** A night this close to the usual one is just a night. */
const SLEEP_TOLERANCE_MIN = 60
export const SLEEP_DEBT_NOTICE_MIN = 120

export function sleepTargetMin(char: WorldCharacter): number {
  const window = char.personaProfile.sleepWindow ? parseWindow(char.personaProfile.sleepWindow) : undefined
  if (!window) return DEFAULT_SLEEP_TARGET_MIN
  return Math.max(300, Math.min(600, (window.end - window.start + 1440) % 1440))
}

/**
 * Adds up sleep over one logical day and settles it when the next begins. Days only partly observed (the first one, or
 * after a long gap) are not judged.
 */
export function trackSleep(
  life: ResidentLife,
  targetMin: number,
  day: string,
  asleep: boolean,
  elapsedMin: number
): ResidentLife {
  const slept = asleep ? elapsedMin : 0
  if (life.sleepDay === day) {
    return slept === 0 || life.sleptMin === undefined ? life : { ...life, sleptMin: life.sleptMin + slept }
  }
  const consecutive = life.sleepDay !== undefined && addDaysToKey(life.sleepDay, 1) === day
  if (!consecutive) return { ...life, sleepDay: day, sleptMin: undefined }
  if (life.sleptMin === undefined) return { ...life, sleepDay: day, sleptMin: slept }
  const short = targetMin - life.sleptMin
  const debt = (life.sleepDebtMin ?? 0) * 0.7 + (short > SLEEP_TOLERANCE_MIN ? short : Math.min(0, short))
  return {
    ...life,
    sleepDay: day,
    sleptMin: slept,
    sleepDebtMin: Math.round(Math.max(0, Math.min(MAX_SLEEP_DEBT_MIN, debt)))
  }
}

// ── Illness ─────────────────────────────────────────────────────────────────

const COLD_MS = 40 * HOUR_MS
const IMMUNE_MS = 6 * DAY_MS

/** Going out in the rain without an umbrella, more so when short on sleep, can end in a cold. */
export function maybeCatchCold(
  life: ResidentLife,
  input: { seed: number; weather: WeatherKind; hasUmbrella: boolean; now: number }
): WorldIllness | undefined {
  if (life.illness || input.weather !== 'rainy' || input.hasUmbrella) return undefined
  if (life.recoveredAt !== undefined && input.now - life.recoveredAt < IMMUNE_MS) return undefined
  const tired = (life.sleepDebtMin ?? 0) >= SLEEP_DEBT_NOTICE_MIN
  if (createRng(input.seed)() >= (tired ? 0.5 : 0.25)) return undefined
  return {
    label: '着凉感冒',
    cause: tired ? '没睡够又淋了雨' : '出门淋了雨',
    since: input.now,
    recoversAt: input.now + COLD_MS
  }
}

/** Time heals a cold, and time asleep counts double. */
export function healIllness(life: ResidentLife, now: number, asleep: boolean, elapsedMin: number): ResidentLife {
  if (!life.illness) return life
  const recoversAt = life.illness.recoversAt - (asleep ? elapsedMin * 60_000 : 0)
  if (now >= recoversAt) return { ...life, illness: undefined, recoveredAt: now }
  return asleep ? { ...life, illness: { ...life.illness, recoversAt } } : life
}

export function hasUmbrella(items: Iterable<WorldItem>, presetId: string): boolean {
  for (const item of items) {
    if (item.ownerPresetId === presetId && (item.name.includes('伞') || item.tags.includes('umbrella'))) return true
  }
  return false
}

/** What being ill or short on sleep costs on top of normal decay. */
export function strainNeeds(needs: WorldNeeds, life: ResidentLife, asleep: boolean, elapsedMin: number): WorldNeeds {
  const ill = life.illness !== undefined
  const tired = (life.sleepDebtMin ?? 0) >= SLEEP_DEBT_NOTICE_MIN
  if (asleep || (!ill && !tired)) return needs
  return {
    ...needs,
    energy: clampNeed(needs.energy - ((ill ? 0.03 : 0) + (tired ? 0.02 : 0)) * elapsedMin),
    comfort: clampNeed(needs.comfort - (ill ? 0.02 : 0) * elapsedMin)
  }
}

export function wellbeingBias(life: ResidentLife, tags: readonly string[], outing: boolean): number {
  const ill = life.illness !== undefined
  const tired = (life.sleepDebtMin ?? 0) >= SLEEP_DEBT_NOTICE_MIN
  if (!ill && !tired) return 0
  if (outing) return ill ? -1 : -0.2
  return tags.includes('nap') || tags.includes('rest') ? 0.5 : 0
}

// ── Outfit ──────────────────────────────────────────────────────────────────

const OUTFITS: readonly { label: string; seasons: readonly SeasonKind[]; tags: readonly string[] }[] = [
  { label: '浅色衬衫配针织开衫', seasons: ['spring', 'autumn'], tags: ['mild'] },
  { label: '卫衣配休闲长裤', seasons: ['spring', 'autumn'], tags: ['home'] },
  { label: '薄风衣配帆布鞋', seasons: ['spring', 'autumn'], tags: ['breezy', 'cloudy'] },
  { label: '防水外套配短靴', seasons: ['spring', 'autumn', 'winter'], tags: ['rainy'] },
  { label: '棉质短袖配宽松短裤', seasons: ['summer'], tags: ['sunny', 'home'] },
  { label: '亚麻衬衫配凉鞋', seasons: ['summer'], tags: ['breezy', 'cloudy'] },
  { label: '速干短袖配轻便雨衣', seasons: ['summer'], tags: ['rainy'] },
  { label: '厚毛衣配围巾', seasons: ['winter'], tags: ['cloudy', 'home'] },
  { label: '羽绒外套配毛线帽', seasons: ['winter'], tags: ['breezy', 'sunny'] },
  { label: '精心搭配的节日装扮', seasons: ['spring', 'summer', 'autumn', 'winter'], tags: ['celebration'] }
]

export const SLEEPWEAR = '舒服的睡衣'

export function pickOutfit(input: {
  wardrobe?: readonly WorldWardrobeEntry[]
  season: SeasonKind
  weather: WeatherKind
  celebrating: boolean
  previous?: string
  day: string
  seed: number
}): WorldOutfit {
  const own = input.wardrobe ?? []
  const pool =
    own.length > 0
      ? own.map((entry) => ({ label: entry.label, tags: entry.tags ?? [] }))
      : OUTFITS.filter((outfit) => outfit.seasons.includes(input.season))
  const rng = createRng(input.seed)
  const seasons: readonly string[] = ['spring', 'summer', 'autumn', 'winter']
  let best = pool[0]!
  let bestScore = -Infinity
  for (const outfit of pool) {
    const offSeason = outfit.tags.some((tag) => seasons.includes(tag)) && !outfit.tags.includes(input.season)
    const score =
      (outfit.tags.includes(input.weather) ? 0.8 : 0) +
      (outfit.tags.includes('celebration') ? (input.celebrating ? 1.5 : -1) : 0) -
      (offSeason ? 2 : 0) -
      (outfit.label === input.previous ? 0.7 : 0) +
      rng() * 0.5
    if (score > bestScore) {
      best = outfit
      bestScore = score
    }
  }
  return { label: best.label, day: input.day, source: 'auto' }
}

/** What they are wearing this minute: sleepwear in bed, otherwise the day's outfit. */
export function wearing(char: WorldCharacter): string | undefined {
  if (normalizeSleepInfo(char.sleep).state !== 'awake' || char.activityKind === 'sleep') return SLEEPWEAR
  return char.life?.outfit?.label
}

// ── Life phases ─────────────────────────────────────────────────────────────

export function activePhases(char: WorldCharacter, day: string): WorldLifePhase[] {
  return (char.life?.phases ?? []).filter((phase) => phase.fromDay <= day && day <= phase.toDay)
}

export function describePhase(phase: WorldLifePhase, day: string): string {
  const total = diffDaysBetween(phase.fromDay, phase.toDay) + 1
  const index = diffDaysBetween(phase.fromDay, day) + 1
  return `${phase.title}（第 ${index}/${total} 天${phase.note ? `，${phase.note}` : ''}）`
}

// ── Pantry ──────────────────────────────────────────────────────────────────

export const PANTRY_FULL = 18
export const PANTRY_LOW = 5
const GROCERIES = ['牛奶', '鸡蛋', '吐司', '青菜', '番茄', '挂面', '速冻水饺', '布丁', '水果', '茶包'] as const

/** Undefined for anything that is not a kitchen. */
export function pantryOf(obj: WorldObject): number | undefined {
  if (!obj.affordances.some((affordance) => affordance.id === 'cook_meal')) return undefined
  const stored = obj.state['pantry']
  return typeof stored === 'number' && Number.isFinite(stored) ? stored : PANTRY_FULL
}

export function pantryCost(affordanceId: string): number {
  return affordanceId === 'cook_meal' ? 2 : affordanceId === 'make_snack' ? 1 : 0
}

export function pantryState(servings: number): { pantry: number; snacks: string; fridgeSummary: string } {
  const pantry = Math.max(0, Math.min(PANTRY_FULL, servings))
  return {
    pantry,
    snacks: pantry === 0 ? 'empty' : pantry <= PANTRY_LOW ? 'low' : 'stocked',
    fridgeSummary: pantry === 0 ? '空空如也，该去买菜了' : GROCERIES.slice(0, pantry).join('、')
  }
}

// ── Hearsay ─────────────────────────────────────────────────────────────────

/**
 * Only things a resident would happily tell anyone. Diaries, searches, group chat and gifts from users stay out: a
 * listener may repeat hearsay in a chat the original never came from.
 */
const TELLABLE_KINDS: ReadonlySet<WorldEvent['kind']> = new Set(['discovery', 'dream', 'draw'])

export function pickTellable(
  events: readonly WorldEvent[],
  tellerId: string,
  listenerId: string,
  now: number
): WorldEvent | undefined {
  const heard = new Set(
    events.filter((evt) => evt.kind === 'hearsay' && evt.presetId === listenerId).map((evt) => evt.meta?.['sourceId'])
  )
  return events.find(
    (evt) =>
      evt.presetId === tellerId &&
      TELLABLE_KINDS.has(evt.kind) &&
      now - evt.createdAt < 2 * DAY_MS &&
      now >= evt.createdAt &&
      !heard.has(evt.id)
  )
}

// ── Quarrels ────────────────────────────────────────────────────────────────

const RECONCILE_AFTER_MS = 3 * HOUR_MS
const RECONCILE_BY_MS = 48 * HOUR_MS

/** Worn-out people snap more easily; content ones hardly ever do. */
export function quarrels(a: WorldCharacter, b: WorldCharacter, seed: number, messyHome = false): boolean {
  const edgy = (char: WorldCharacter) =>
    char.needs.mood < 40 || char.needs.energy < 25 || (char.life?.sleepDebtMin ?? 0) >= SLEEP_DEBT_NOTICE_MIN
  const chance = 0.02 + (edgy(a) ? 0.08 : 0) + (edgy(b) ? 0.08 : 0) + (messyHome ? 0.04 : 0)
  return createRng(seed)() < chance
}

export function readyToReconcile(since: number, now: number, seed: number): boolean {
  const age = now - since
  if (age >= RECONCILE_BY_MS) return true
  return age >= RECONCILE_AFTER_MS && createRng(seed)() < 0.4
}

export function comfortNeeds(needs: WorldNeeds): WorldNeeds {
  return applyNeedEffects(needs, { mood: 10, social: 8, comfort: 6 }, 30)
}

// ── Weekly recap ────────────────────────────────────────────────────────────

/** The Monday a logical day belongs to. */
export function weekKeyOf(day: string): string {
  const date = parseDayKey(day)
  return date ? addDaysToKey(day, -((date.getDay() + 6) % 7)) : day
}

const RECAP_LABELS: Partial<Record<WorldEvent['kind'], string>> = {
  discovery: '出门带回小物',
  social: '和室友相处',
  visit: '串门走动',
  diary: '写日记',
  draw: '画画',
  search: '上网查东西',
  meal: '吃饭做饭',
  thread_progress: '推进个人计划'
}
const RECAP_HIGHLIGHTS: ReadonlySet<WorldEvent['kind']> = new Set([
  'milestone',
  'discovery',
  'gift',
  'gift_exchange',
  'social',
  'draw'
])

export function summarizeWeek(events: readonly WorldEvent[]): { content: string; highlights: string[] } {
  const counts = new Map<string, number>()
  for (const evt of events) {
    const label = RECAP_LABELS[evt.kind]
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const highlights = [...new Set(events.filter((evt) => RECAP_HIGHLIGHTS.has(evt.kind)).map((evt) => evt.title))].slice(
    0,
    4
  )
  const stats = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([label, count]) => `${label} ${count} 次`)
  return {
    content: [
      stats.length ? `这周${stats.join('，')}。` : '',
      highlights.length ? `记得的事：${highlights.join('、')}。` : ''
    ]
      .filter(Boolean)
      .join(''),
    highlights
  }
}
