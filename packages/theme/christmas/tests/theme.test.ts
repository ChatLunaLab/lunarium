import { describe, expect, it } from 'vitest'
import {
  resolveThemeDefinition,
  sanitizeThemeDefinition,
  type ThemeDefinition,
  type ThemePresentation
} from '@chatluna/ui-client/client'
import { CHRISTMAS_DARK_THEME, CHRISTMAS_LIGHT_THEME, CHRISTMAS_THEMES, isChristmasThemeId } from '../src/themes'
import { CHRISTMAS_PARTS } from '../client/parts'
import { CHRISTMAS_CSS } from '../client/styles'
import { isSafeImageUrl, parseChristmasPrefs } from '../client/preferences'

describe('chatluna-plugin-theme-christmas', () => {
  it('registers valid paired light and dark definitions with presentation parts', () => {
    const map = new Map<string, ThemeDefinition>()
    for (const theme of CHRISTMAS_THEMES) {
      const sanitized = sanitizeThemeDefinition(theme)
      expect(sanitized).toBeDefined()
      expect(Object.keys(sanitized!.tokens).length).toBe(Object.keys(theme.tokens).length)
      map.set(theme.id, sanitized!)
    }

    expect(CHRISTMAS_LIGHT_THEME.label).toEqual(CHRISTMAS_DARK_THEME.label)
    expect(isChristmasThemeId(CHRISTMAS_LIGHT_THEME.id)).toBe(true)
    expect(isChristmasThemeId(CHRISTMAS_DARK_THEME.id)).toBe(true)
    expect(isChristmasThemeId('chatluna.light')).toBe(false)

    const presentations = new Map<string, ThemePresentation>([
      [CHRISTMAS_LIGHT_THEME.id, { themeId: CHRISTMAS_LIGHT_THEME.id, css: CHRISTMAS_CSS, parts: CHRISTMAS_PARTS }],
      [CHRISTMAS_DARK_THEME.id, { themeId: CHRISTMAS_DARK_THEME.id, css: CHRISTMAS_CSS, parts: CHRISTMAS_PARTS }]
    ])

    for (const theme of CHRISTMAS_THEMES) {
      const resolved = resolveThemeDefinition(
        { mode: 'fixed', themeId: theme.id, schemeHint: theme.colorScheme },
        theme.colorScheme === 'dark',
        map,
        presentations
      )
      expect(resolved.degraded).toBe(false)
      expect(resolved.id).toBe(theme.id)
      expect(resolved.colorScheme).toBe(theme.colorScheme)
      expect(resolved.css).toEqual([CHRISTMAS_CSS])
      expect(resolved.parts.button).toBeUndefined()
      expect(resolved.parts.card).toBeUndefined()
      expect(resolved.parts.field).toBeUndefined()
      expect(resolved.parts.sidebarItem).toBe(CHRISTMAS_PARTS.sidebarItem)
    }
  })

  it('sanitizes stored preferences and validates image URLs safely', () => {
    expect(parseChristmasPrefs(null)).toEqual({
      showSnow: true,
      showGarland: true,
      festiveControls: true,
      showMascot: true,
      size: 'md',
      opacity: 0.92,
      customUrl: ''
    })
    expect(
      parseChristmasPrefs({
        showSnow: false,
        showGarland: false,
        festiveControls: false,
        showMascot: true,
        size: 'lg',
        opacity: 0.5,
        customUrl: 'https://example.com/tree.webp'
      })
    ).toEqual({
      showSnow: false,
      showGarland: false,
      festiveControls: false,
      showMascot: true,
      size: 'lg',
      opacity: 0.5,
      customUrl: 'https://example.com/tree.webp'
    })
    expect(isSafeImageUrl('https://example.com/tree.webp')).toBe(true)
    expect(isSafeImageUrl('javascript:alert(1)')).toBe(false)
  })
})
