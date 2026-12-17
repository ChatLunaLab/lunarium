import type {
  ActivityKind,
  ResidentSleepInfo,
  WeatherKind,
  WorldNeedKey,
  WorldNeeds,
  WorldThought
} from './types'

export const NEED_KEYS: readonly WorldNeedKey[] = [
  'energy',
  'hunger',
  'mood',
  'social',
  'curiosity',
  'creativity',
  'comfort'
]

export function defaultNeeds(): WorldNeeds {
  return {
    energy: 78,
    hunger: 75,
    mood: 74,
    social: 68,
    curiosity: 65,
    creativity: 62,
    comfort: 76
  }
}

export function normalizeNeeds(raw: Partial<WorldNeeds> | undefined): WorldNeeds {
  const base = defaultNeeds()
  if (!raw) return base
  return {
    energy: clampNeed(raw.energy ?? base.energy),
    hunger: clampNeed(raw.hunger ?? base.hunger),
    mood: clampNeed(raw.mood ?? base.mood),
    social: clampNeed(raw.social ?? base.social),
    curiosity: clampNeed(raw.curiosity ?? base.curiosity),
    creativity: clampNeed(raw.creativity ?? base.creativity),
    comfort: clampNeed(raw.comfort ?? base.comfort)
  }
}

export function defaultSleepInfo(): ResidentSleepInfo {
  return {
    state: 'awake',
    grumpiness: 0,
    disturbedCount: 0
  }
}

export function normalizeSleepInfo(raw: ResidentSleepInfo | undefined): ResidentSleepInfo {
  if (!raw) return defaultSleepInfo()
  return {
    ...raw,
    state: raw.state === 'asleep' || raw.state === 'groggy' ? raw.state : 'awake',
    grumpiness: Number.isFinite(raw.grumpiness) ? Math.max(0, Math.min(3, Math.round(raw.grumpiness))) : 0,
    disturbedCount: Number.isFinite(raw.disturbedCount) ? Math.max(0, Math.round(raw.disturbedCount)) : 0
  }
}

export function clampNeed(value: number): number {
  if (!Number.isFinite(value)) return 50
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10))
}

/**
 * Dave Mark IAUS response curve: urgency increases non-linearly as a need drops below 50,
 * keeping small dips calm while severe deficits decisively take priority.
 */
export function needUrgency(value: number, exponent = 1.8): number {
  const deficit = Math.max(0, Math.min(1, (100 - clampNeed(value)) / 100))
  return Math.pow(deficit, exponent)
}

export type MealWindow = 'breakfast' | 'lunch' | 'tea' | 'dinner' | 'late_snack'

export function mealWindowOf(hour: number): MealWindow | undefined {
  if (hour >= 7 && hour < 10) return 'breakfast'
  if (hour >= 11 && hour < 14) return 'lunch'
  if (hour >= 15 && hour < 17) return 'tea'
  if (hour >= 18 && hour < 21) return 'dinner'
  if (hour >= 21 && hour < 24) return 'late_snack'
  return undefined
}

export function mealWindowLabel(window: MealWindow | undefined): string {
  switch (window) {
    case 'breakfast':
      return '早餐'
    case 'lunch':
      return '午饭'
    case 'tea':
      return '下午茶'
    case 'dinner':
      return '晚饭'
    case 'late_snack':
      return '夜宵'
    default:
      return '加餐'
  }
}

/** Deterministic per-minute circadian-modulated need decay when idle or in routine activity. */
export function decayNeeds(
  rawNeeds: WorldNeeds,
  elapsedMin: number,
  hour: number,
  activityKind: ActivityKind
): WorldNeeds {
  const needs = normalizeNeeds(rawNeeds)
  if (elapsedMin <= 0) return needs
  const isLateNight = hour >= 23 || hour < 6
  const sleeping = activityKind === 'sleep'
  const energyRate = sleeping
    ? 0.24
    : isLateNight
      ? -0.14
      : activityKind === 'busy'
        ? -0.09
        : -0.055
  const hungerRate = sleeping ? -0.02 : activityKind === 'outing' ? -0.16 : -0.12
  return {
    energy: clampNeed(needs.energy + energyRate * elapsedMin),
    hunger: clampNeed(needs.hunger + hungerRate * elapsedMin),
    mood: clampNeed(needs.mood + (sleeping ? 0.03 : -0.025) * elapsedMin),
    social: clampNeed(needs.social + (sleeping ? -0.008 : -0.045) * elapsedMin),
    curiosity: clampNeed(needs.curiosity + (sleeping ? -0.005 : -0.05) * elapsedMin),
    creativity: clampNeed(needs.creativity + (sleeping ? 0.01 : -0.035) * elapsedMin),
    comfort: clampNeed(needs.comfort + (sleeping ? 0.07 : -0.03) * elapsedMin)
  }
}

export function applyNeedEffects(
  rawNeeds: WorldNeeds,
  effects: Partial<Record<WorldNeedKey, number>>,
  durationMin: number
): WorldNeeds {
  const needs = normalizeNeeds(rawNeeds)
  const scale = Math.max(0.2, Math.min(2.5, durationMin / 30))
  const next: WorldNeeds = { ...needs }
  for (const key of NEED_KEYS) {
    const delta = effects[key]
    if (delta !== undefined) next[key] = clampNeed(next[key] + delta * scale)
  }
  return next
}

/**
 * RimWorld / Dwarf Fortress categorized thought buffer:
 * keeps at most one strongest active thought per category and prunes expired thoughts,
 * preventing mood saturation or repetitive-event drift.
 */
export function upsertThought(
  thoughts: readonly WorldThought[],
  incoming: WorldThought,
  now: number,
  maxSlots = 8
): WorldThought[] {
  const active = thoughts.filter((thought) => thought.expiresAt > now)
  const byCategory = new Map<WorldThought['category'], WorldThought>()
  for (const thought of active) {
    const existing = byCategory.get(thought.category)
    if (!existing || Math.abs(thought.valence) >= Math.abs(existing.valence)) {
      byCategory.set(thought.category, thought)
    }
  }
  const existing = byCategory.get(incoming.category)
  if (!existing || Math.abs(incoming.valence) >= Math.abs(existing.valence) || incoming.createdAt >= existing.createdAt) {
    byCategory.set(incoming.category, incoming)
  }
  return [...byCategory.values()]
    .sort((a, b) => Math.abs(b.valence) - Math.abs(a.valence) || b.createdAt - a.createdAt)
    .slice(0, maxSlots)
}

export function deriveMoodLabel(
  rawNeeds: WorldNeeds,
  thoughts: readonly WorldThought[],
  now: number,
  sleep?: ResidentSleepInfo
): string {
  const needs = normalizeNeeds(rawNeeds)
  if (sleep?.state === 'asleep') return '安稳熟睡'
  if (sleep?.state === 'groggy') {
    if (sleep.grumpiness >= 3) return '起床气爆表'
    if (sleep.grumpiness >= 2) return '有起床气'
    return '迷糊困倦'
  }
  const activeThoughts = thoughts.filter((thought) => thought.expiresAt > now)
  const thoughtBonus = activeThoughts.reduce((sum, item) => sum + item.valence, 0)
  const score = clampNeed(
    needs.mood * 0.45 + needs.comfort * 0.2 + needs.energy * 0.2 + needs.hunger * 0.15 + thoughtBonus * 0.6
  )
  if (needs.energy < 22) return '困倦'
  if (needs.hunger < 24) return '有点饿'
  if (score >= 82) return '开心'
  if (score >= 68) return '惬意'
  if (score >= 52) return '平静'
  if (score >= 36) return '有点闷'
  return '疲惫'
}

/** Time-of-day aware weather phrasing so 2:00 AM never claims "太阳挺好 / 晴朗微暖". */
export function weatherLabelFor(weather: WeatherKind, hour: number): string {
  const isNight = hour >= 20 || hour < 6
  if (isNight) {
    switch (weather) {
      case 'sunny':
      case 'starry':
        return '晴朗夜空'
      case 'cloudy':
        return '多云微凉的夜色'
      case 'rainy':
        return '细雨夜色'
      case 'breezy':
        return '微凉晚风'
    }
  }
  switch (weather) {
    case 'sunny':
      return hour < 10 ? '晨光微暖' : hour >= 17 ? '柔和落日' : '晴朗微暖'
    case 'starry':
      return '晴朗清爽'
    case 'cloudy':
      return '多云柔和'
    case 'rainy':
      return '细雨淅沥'
    case 'breezy':
      return '微风轻拂'
  }
}

export function initialWeatherFor(hour: number): WeatherKind {
  return hour >= 20 || hour < 6 ? 'starry' : 'sunny'
}

/** Deterministic 32-bit FNV-1a hash for seeded PRNG offline catch-up. */
export function hashSeed(...parts: readonly (string | number)[]): number {
  let hash = 2166136261
  for (const part of parts) {
    const text = String(part)
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
  }
  return hash >>> 0
}

/** Mulberry32 deterministic PRNG returning values in [0, 1). */
export function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function timeOfDayOf(now: number): 'morning' | 'afternoon' | 'evening' | 'night' {
  const hour = new Date(now).getHours()
  if (hour >= 6 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  if (hour >= 18 && hour < 22) return 'evening'
  return 'night'
}

export function inHourWindow(hour: number, window: readonly [number, number]): boolean {
  const [start, end] = window
  if (start === end) return true
  if (start < end) return hour >= start && hour < end
  return hour >= start || hour < end
}

export function logicalDayKey(now: number, dayStartHour: number): string {
  const date = new Date(now)
  if (date.getHours() < dayStartHour) {
    date.setDate(date.getDate() - 1)
  }
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function formatClock(now: number): string {
  const date = new Date(now)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function parseClockMinutes(clock: string): number | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim())
  if (!match) return undefined
  const h = Number(match[1])
  const m = Number(match[2])
  if (h < 0 || h > 23 || m < 0 || m > 59) return undefined
  return h * 60 + m
}
