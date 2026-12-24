export type MascotSize = 'sm' | 'md' | 'lg'

export interface ChristmasPreferences {
  showSnow: boolean
  showGarland: boolean
  festiveControls: boolean
  showMascot: boolean
  size: MascotSize
  opacity: number
  customUrl: string
}

export const CHRISTMAS_PREF_KEY = 'chatluna.theme.christmas.prefs'

export const DEFAULT_CHRISTMAS_PREFS: ChristmasPreferences = {
  showSnow: true,
  showGarland: true,
  festiveControls: true,
  showMascot: true,
  size: 'md',
  opacity: 0.92,
  customUrl: ''
}

export const MASCOT_WIDTH: Readonly<Record<MascotSize, number>> = {
  sm: 156,
  md: 204,
  lg: 256
}

export function isSafeImageUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/')) return true
  if (/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/i.test(trimmed)) return true
  return false
}

export function parseChristmasPrefs(value: unknown): ChristmasPreferences {
  if (!value || typeof value !== 'object') return DEFAULT_CHRISTMAS_PREFS
  const obj = value as Record<string, unknown>
  const size: MascotSize = obj['size'] === 'sm' || obj['size'] === 'md' || obj['size'] === 'lg' ? obj['size'] : 'md'
  const rawOpacity = typeof obj['opacity'] === 'number' && Number.isFinite(obj['opacity']) ? obj['opacity'] : 0.92
  const opacity = Math.min(1, Math.max(0.15, Math.round(rawOpacity * 100) / 100))
  const customUrl = typeof obj['customUrl'] === 'string' ? obj['customUrl'].trim() : ''
  return {
    showSnow: typeof obj['showSnow'] === 'boolean' ? obj['showSnow'] : true,
    showGarland: typeof obj['showGarland'] === 'boolean' ? obj['showGarland'] : true,
    festiveControls: typeof obj['festiveControls'] === 'boolean' ? obj['festiveControls'] : true,
    showMascot: typeof obj['showMascot'] === 'boolean' ? obj['showMascot'] : true,
    size,
    opacity,
    customUrl
  }
}
