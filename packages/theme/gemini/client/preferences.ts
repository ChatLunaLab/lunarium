export type MascotSize = 'sm' | 'md' | 'lg'

export interface GeminiPreferences {
  showMascot: boolean
  starlightGlow: boolean
  size: MascotSize
  opacity: number
  customUrl: string
}

export const GEMINI_PREF_KEY = 'chatluna.theme.gemini.prefs'

export const DEFAULT_GEMINI_PREFS: GeminiPreferences = {
  showMascot: true,
  starlightGlow: true,
  size: 'md',
  opacity: 0.9,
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

export function parseGeminiPrefs(value: unknown): GeminiPreferences {
  if (!value || typeof value !== 'object') return DEFAULT_GEMINI_PREFS
  const obj = value as Record<string, unknown>
  const size: MascotSize = obj['size'] === 'sm' || obj['size'] === 'md' || obj['size'] === 'lg' ? obj['size'] : 'md'
  const rawOpacity = typeof obj['opacity'] === 'number' && Number.isFinite(obj['opacity']) ? obj['opacity'] : 0.9
  const opacity = Math.min(1, Math.max(0.15, Math.round(rawOpacity * 100) / 100))
  const customUrl = typeof obj['customUrl'] === 'string' ? obj['customUrl'].trim() : ''
  return {
    showMascot: typeof obj['showMascot'] === 'boolean' ? obj['showMascot'] : true,
    starlightGlow: typeof obj['starlightGlow'] === 'boolean' ? obj['starlightGlow'] : true,
    size,
    opacity,
    customUrl
  }
}
