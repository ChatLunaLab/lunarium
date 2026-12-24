export type MascotSize = 'sm' | 'md' | 'lg'

export interface MurasamePreferences {
  showMascot: boolean
  size: MascotSize
  opacity: number
  customUrl: string
}

export const MURASAME_PREF_KEY = 'chatluna.theme.murasame.prefs'

export const DEFAULT_MURASAME_PREFS: MurasamePreferences = {
  showMascot: true,
  size: 'md',
  opacity: 0.88,
  customUrl: ''
}

export const MASCOT_WIDTH: Readonly<Record<MascotSize, number>> = {
  sm: 148,
  md: 196,
  lg: 248
}

export function isSafeImageUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/')) return true
  if (/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/i.test(trimmed)) return true
  return false
}

export function parseMurasamePrefs(value: unknown): MurasamePreferences {
  if (!value || typeof value !== 'object') return DEFAULT_MURASAME_PREFS
  const obj = value as Record<string, unknown>
  const size: MascotSize = obj['size'] === 'sm' || obj['size'] === 'md' || obj['size'] === 'lg' ? obj['size'] : 'md'
  const rawOpacity = typeof obj['opacity'] === 'number' && Number.isFinite(obj['opacity']) ? obj['opacity'] : 0.88
  const opacity = Math.min(1, Math.max(0.15, Math.round(rawOpacity * 100) / 100))
  const customUrl = typeof obj['customUrl'] === 'string' ? obj['customUrl'].trim() : ''
  return {
    showMascot: typeof obj['showMascot'] === 'boolean' ? obj['showMascot'] : true,
    size,
    opacity,
    customUrl
  }
}
