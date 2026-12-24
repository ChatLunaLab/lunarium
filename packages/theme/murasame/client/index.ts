import type { Context } from 'cordis'
import { MURASAME_DARK_THEME_ID, MURASAME_LIGHT_THEME_ID } from '../src/themes'
import en from './locales/en.yml'
import zh from './locales/zh.yml'
import { MurasameOverlay } from './overlay'
import { MurasameAppearanceSettings } from './settings'
import { MURASAME_CSS } from './styles'

export default function apply(ctx: Context): void {
  ctx.locale.register('themeMurasame', { zh, en })

  ctx.effect(() => {
    const disposeLight = ctx.theme.registerPresentation({
      themeId: MURASAME_LIGHT_THEME_ID,
      css: MURASAME_CSS
    })
    const disposeDark = ctx.theme.registerPresentation({
      themeId: MURASAME_DARK_THEME_ID,
      css: MURASAME_CSS
    })
    return () => {
      disposeLight()
      disposeDark()
    }
  }, 'theme-murasame:presentation')

  ctx.slots.overlay({
    id: 'theme-murasame.mascot',
    order: 20,
    component: MurasameOverlay
  })

  ctx.slots.register(
    'settings.appearance',
    {
      id: 'theme-murasame.settings',
      order: 60
    },
    MurasameAppearanceSettings
  )
}
