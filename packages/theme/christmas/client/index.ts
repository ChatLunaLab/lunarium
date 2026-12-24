import type { Context } from 'cordis'
import { CHRISTMAS_DARK_THEME_ID, CHRISTMAS_LIGHT_THEME_ID } from '../src/themes'
import en from './locales/en.yml'
import zh from './locales/zh.yml'
import { CHRISTMAS_ARTWORK_CSS } from './artwork'
import { ChristmasOverlay } from './overlay'
import { CHRISTMAS_PARTS } from './parts'
import { ChristmasAppearanceSettings } from './settings'
import { CHRISTMAS_CSS } from './styles'

export default function apply(ctx: Context): void {
  ctx.locale.register('themeChristmas', { zh, en })
  const css = `${CHRISTMAS_ARTWORK_CSS}\n${CHRISTMAS_CSS}`

  ctx.effect(() => {
    const disposeLight = ctx.theme.registerPresentation({
      themeId: CHRISTMAS_LIGHT_THEME_ID,
      css,
      parts: CHRISTMAS_PARTS
    })
    const disposeDark = ctx.theme.registerPresentation({
      themeId: CHRISTMAS_DARK_THEME_ID,
      css,
      parts: CHRISTMAS_PARTS
    })
    return () => {
      disposeLight()
      disposeDark()
    }
  }, 'theme-christmas:presentation')

  ctx.slots.overlay({
    id: 'theme-christmas.decorations',
    order: 22,
    component: ChristmasOverlay
  })

  ctx.slots.register(
    'settings.appearance',
    {
      id: 'theme-christmas.settings',
      order: 62
    },
    ChristmasAppearanceSettings
  )
}
