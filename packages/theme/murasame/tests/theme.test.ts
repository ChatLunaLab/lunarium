import { describe, expect, it } from 'vitest'
import { resolveThemeDefinition, sanitizeThemeDefinition, type ThemeDefinition } from '@chatluna/ui-client/client'
import { isMurasameThemeId, MURASAME_DARK_THEME, MURASAME_LIGHT_THEME, MURASAME_THEMES } from '../src/themes'
import { isSafeImageUrl, parseMurasamePrefs } from '../client/preferences'

describe('chatluna-plugin-theme-murasame', () => {
  it('registers valid paired light and dark definitions with identical labels', () => {
    const map = new Map<string, ThemeDefinition>()
    for (const theme of MURASAME_THEMES) {
      const sanitized = sanitizeThemeDefinition(theme)
      expect(sanitized).toBeDefined()
      expect(Object.keys(sanitized!.tokens).length).toBe(Object.keys(theme.tokens).length)
      map.set(theme.id, sanitized!)
    }

    expect(MURASAME_LIGHT_THEME.label).toEqual(MURASAME_DARK_THEME.label)
    expect(isMurasameThemeId(MURASAME_LIGHT_THEME.id)).toBe(true)
    expect(isMurasameThemeId(MURASAME_DARK_THEME.id)).toBe(true)
    expect(isMurasameThemeId('chatluna.light')).toBe(false)

    for (const theme of MURASAME_THEMES) {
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
    expect(parseMurasamePrefs(null)).toEqual({
      showMascot: true,
      size: 'md',
      opacity: 0.88,
      customUrl: ''
    })
    expect(
      parseMurasamePrefs({ showMascot: false, size: 'lg', opacity: 2.5, customUrl: '  https://a.test/x.webp  ' })
    ).toEqual({
      showMascot: false,
      size: 'lg',
      opacity: 1,
      customUrl: 'https://a.test/x.webp'
    })
    expect(isSafeImageUrl('https://example.com/murasame.webp')).toBe(true)
    expect(isSafeImageUrl('data:image/webp;base64,AAAA')).toBe(true)
    expect(isSafeImageUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
  })
})
