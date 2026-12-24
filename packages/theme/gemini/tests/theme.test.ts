import { describe, expect, it } from 'vitest'
import { resolveThemeDefinition, sanitizeThemeDefinition, type ThemeDefinition } from '@chatluna/ui-client/client'
import { GEMINI_DARK_THEME, GEMINI_LIGHT_THEME, GEMINI_THEMES, isGeminiThemeId } from '../src/themes'
import { isSafeImageUrl, parseGeminiPrefs } from '../client/preferences'

describe('chatluna-plugin-theme-gemini', () => {
  it('registers valid paired light and dark definitions with identical labels', () => {
    const map = new Map<string, ThemeDefinition>()
    for (const theme of GEMINI_THEMES) {
      const sanitized = sanitizeThemeDefinition(theme)
      expect(sanitized).toBeDefined()
      expect(Object.keys(sanitized!.tokens).length).toBe(Object.keys(theme.tokens).length)
      map.set(theme.id, sanitized!)
    }

    expect(GEMINI_LIGHT_THEME.label).toEqual(GEMINI_DARK_THEME.label)
    expect(isGeminiThemeId(GEMINI_LIGHT_THEME.id)).toBe(true)
    expect(isGeminiThemeId(GEMINI_DARK_THEME.id)).toBe(true)
    expect(isGeminiThemeId('chatluna.dark')).toBe(false)

    for (const theme of GEMINI_THEMES) {
      const resolved = resolveThemeDefinition(
        { mode: 'fixed', themeId: theme.id, schemeHint: theme.colorScheme },
        theme.colorScheme === 'dark',
        map
      )
      expect(resolved.degraded).toBe(false)
      expect(resolved.id).toBe(theme.id)
      expect(resolved.colorScheme).toBe(theme.colorScheme)
      expect(resolved.tokens['--primary']).toBeTruthy()
      expect(resolved.tokens['--background']).toBe(theme.colorScheme === 'dark' ? '#0f0f0f' : '#ffffff')
    }
  })

  it('sanitizes stored preferences and validates image URLs safely', () => {
    expect(parseGeminiPrefs(null)).toEqual({
      showMascot: true,
      starlightGlow: true,
      size: 'md',
      opacity: 0.9,
      customUrl: ''
    })
    expect(
      parseGeminiPrefs({ showMascot: true, starlightGlow: false, size: 'sm', opacity: 0.05, customUrl: '/custom.png' })
    ).toEqual({
      showMascot: true,
      starlightGlow: false,
      size: 'sm',
      opacity: 0.15,
      customUrl: '/custom.png'
    })
    expect(isSafeImageUrl('https://example.com/gemini.webp')).toBe(true)
    expect(isSafeImageUrl('javascript:alert(1)')).toBe(false)
  })
})
