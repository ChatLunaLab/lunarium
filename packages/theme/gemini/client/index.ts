import type { Context } from 'cordis'
import { GEMINI_DARK_THEME_ID, GEMINI_LIGHT_THEME_ID } from '../src/themes'
import en from './locales/en.yml'
import zh from './locales/zh.yml'
import { GeminiOverlay } from './overlay'
import { GeminiAppearanceSettings } from './settings'
import { GEMINI_CSS } from './styles'

export default function apply(ctx: Context): void {
  ctx.locale.register('themeGemini', { zh, en })

  ctx.effect(() => {
    const disposeLight = ctx.theme.registerPresentation({
      themeId: GEMINI_LIGHT_THEME_ID,
      css: GEMINI_CSS
    })
    const disposeDark = ctx.theme.registerPresentation({
      themeId: GEMINI_DARK_THEME_ID,
      css: GEMINI_CSS
    })
    return () => {
      disposeLight()
      disposeDark()
    }
  }, 'theme-gemini:presentation')

  ctx.slots.overlay({
    id: 'theme-gemini.mascot',
    order: 21,
    component: GeminiOverlay
  })

  ctx.slots.register(
    'settings.appearance',
    {
      id: 'theme-gemini.settings',
      order: 61
    },
    GeminiAppearanceSettings
  )
}
