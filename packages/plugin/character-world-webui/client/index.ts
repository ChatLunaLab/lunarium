import type { Context } from 'cordis'
import type {} from '../src/types'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export default function apply(ctx: Context): void {
  ctx.locale.register('character-world', { zh, en })
  const t = ctx.locale.bind('character-world')

  ctx.slots.route({
    path: '/world/:tab?',
    page: async () => (await import('./page')).CharacterWorldPage,
    title: () => t('title'),
    icon: 'home',
    order: 12,
    group: 'character',
    groupTitle: () => t('navGroup'),
    groupOrder: 32
  })

  ctx.slots.widget({
    id: 'character-world.overview',
    order: 24,
    title: () => t('widget.title'),
    icon: 'home',
    link: '/world',
    sizes: ['md', 'lg', 'wide'],
    page: async () => (await import('./widget')).WorldDashboardWidget
  })
}
