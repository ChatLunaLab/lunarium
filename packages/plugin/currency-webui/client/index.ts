import type { Context } from 'cordis'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export default function apply(ctx: Context): void {
  ctx.locale.register('currency', { zh, en })
  const t = ctx.locale.bind('currency')

  ctx.slots.route({
    path: '/currency/:tab?',
    page: async () => (await import('./page')).CurrencyPage,
    title: () => t('title'),
    icon: 'coins',
    order: 45,
    group: 'capabilities',
    groupOrder: 35
  })

  ctx.slots.widget({
    id: 'currency.overview',
    order: 75,
    title: () => t('dashboard.title'),
    description: () => t('dashboard.about'),
    icon: 'coins',
    link: '/currency',
    sizes: ['sm', 'md', 'lg'],
    optional: true,
    page: async () => (await import('./dashboard')).CurrencyOverviewWidget
  })
}
