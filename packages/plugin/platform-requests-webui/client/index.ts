import type { Context } from 'cordis'
import { lazySlot } from '@chatluna/ui-client/client'
import { registerReactFormExtension } from '@chatluna/ui-schema-form/client'
import { DestinationField } from './destination-field'
import type {} from '../src/types'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export default function apply(ctx: Context): void {
  ctx.locale.register('platform-requests', { zh, en })
  const t = ctx.locale.bind('platform-requests')

  ctx.slots.route({
    path: '/platform-requests/:tab?',
    page: async () => (await import('./page')).PlatformRequestsPage,
    title: () => t('title'),
    icon: 'inbox',
    order: 20,
    group: 'multibot',
    groupTitle: () => t('navGroup'),
    groupOrder: 38
  })

  ctx.effect(() =>
    // The role `buildDestinationSchema` gives its resolved union (`DESTINATION_SCHEMA_NAME`); a value import would bundle the server package.
    registerReactFormExtension({
      type: 'union',
      role: 'platform-requests:destination',
      component: DestinationField,
      priority: 30
    })
  )

  ctx.slots.register(
    'dashboard.attention',
    { id: 'platform-requests.pending', order: 25 },
    lazySlot(async () => (await import('./attention')).PendingRequestsAttention)
  )
}
