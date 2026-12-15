import type { Context } from 'cordis'
import type {} from '../src/types'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export default function apply(ctx: Context): void {
  ctx.locale.register('shared-memory', { zh, en })
  const t = ctx.locale.bind('shared-memory')

  ctx.slots.route({
    path: '/shared-memory/:tab?',
    page: async () => (await import('./page')).SharedMemoryPage,
    title: () => t('title'),
    icon: 'users',
    order: 10,
    group: 'multibot',
    groupTitle: () => t('navGroup'),
    groupOrder: 38
  })
}
