import type {
  ActivityKind,
  WorldNeedKey,
  WorldNeeds,
  WorldThought
} from './types'

export const NEED_KEYS: readonly WorldNeedKey[] = [
  'energy',
  'mood',
  'social',
  'curiosity',
  'creativity',
  'comfort'
]

export function defaultNeeds(): WorldNeeds {
  return {
    energy: 78,
    mood: 74,
    social: 68,
    curiosity: 65,
    creativity: 62,
    comfort: 76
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

/** Deterministic per-minute circadian-modulated need decay when idle or in routine activity. */
export function decayNeeds(
  needs: WorldNeeds,
  elapsedMin: number,
  hour: number,
  activityKind: ActivityKind
): WorldNeeds {
  if (elapsedMin <= 0) return needs
  const isLateNight = hour >= 23 || hour < 6
  const energyRate =
    activityKind === 'sleep'
      ? 0.22 // recovering while asleep
      : isLateNight
        ? -0.14
        : activityKind === 'busy'
          ? -0.09
          : -0.055
  return {
    energy: clampNeed(needs.energy + energyRate * elapsedMin),
    mood: clampNeed(needs.mood + (activityKind === 'sleep' ? 0.03 : -0.025) * elapsedMin),
    social: clampNeed(needs.social + (activityKind === 'sleep' ? -0.01 : -0.045) * elapsedMin),
    curiosity: clampNeed(needs.curiosity + (activityKind === 'sleep' ? -0.005 : -0.05) * elapsedMin),
    creativity: clampNeed(needs.creativity + (activityKind === 'sleep' ? 0.01 : -0.035) * elapsedMin),
    comfort: clampNeed(needs.comfort + (activityKind === 'sleep' ? 0.06 : -0.03) * elapsedMin)
  }
}

export function applyNeedEffects(
  needs: WorldNeeds,
  effects: Partial<Record<WorldNeedKey, number>>,
  durationMin: number
): WorldNeeds {
  const scale = Math.max(0.25, Math.min(3, durationMin / 30))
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

export function deriveMoodLabel(needs: WorldNeeds, thoughts: readonly WorldThought[], now: number): string {
  const activeThoughts = thoughts.filter((thought) => thought.expiresAt > now)
  const thoughtBonus = activeThoughts.reduce((sum, item) => sum + item.valence, 0)
  const score = clampNeed(needs.mood * 0.55 + needs.comfort * 0.25 + needs.energy * 0.2 + thoughtBonus * 0.6)
  if (needs.energy < 22) return '困倦'
  if (score >= 82) return '开心'
  if (score >= 68) return '惬意'
  if (score >= 52) return '平静'
  if (score >= 36) return '有点闷'
  return '疲惫'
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
