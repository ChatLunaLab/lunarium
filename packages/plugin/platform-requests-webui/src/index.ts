import type { Context } from 'cordis'
import Schema from 'schemastery'
import { isBotOnline } from '@chatluna/satori'
import { ApiError } from '@chatluna/server'
import { type ActionContext, actionSubject, type StateContext } from '@chatluna/ui-server'
import type {} from '@chatluna/permission'
import type {} from '@chatluna/ui-server'
import type {} from 'chatluna-plugin-platform-requests'
import type { PlatformRequestsSnapshot, RequestBotOptionView } from './types'

export * from './types'

export const name = 'chatluna-platform-requests-webui'
export const inject = ['chatluna_platform_requests', 'chatluna_webui', 'permissions', 'satori']

const KindSchema = Schema.union([
  Schema.const('friend' as const),
  Schema.const('guild-invite' as const),
  Schema.const('guild-member' as const)
])

const RuleInput = Schema.object({
  id: Schema.string().optional(),
  bot: Schema.string().default('*'),
  kinds: Schema.array(KindSchema).default(['friend', 'guild-invite', 'guild-member']),
  action: Schema.union([
    Schema.const('agent' as const),
    Schema.const('approve' as const),
    Schema.const('reject' as const),
    Schema.const('ignore' as const)
  ]).default('agent'),
  destination: Schema.string().default('owner'),
  comment: Schema.string().default(''),
  matchComment: Schema.string().default('')
})

async function hasPermission(ctx: Context, user: string, permission: string): Promise<boolean> {
  const verdict = await ctx.permissions.evaluate(permission, {
    subject: { platform: 'webui', user }
  })
  return verdict.effect === 'allow'
}

async function requirePermission(ctx: Context, action: ActionContext, permission: string): Promise<void> {
  const verdict = await ctx.permissions.evaluate(permission, { subject: actionSubject(action) })
  if (verdict.effect !== 'allow') {
    throw new ApiError('FORBIDDEN', `Missing permission: ${permission}`)
  }
}

async function requireView(ctx: Context, context?: StateContext): Promise<void> {
  if (!context?.user) return
  if (!(await hasPermission(ctx, context.user, 'platform-requests.view'))) {
    throw new ApiError('FORBIDDEN', 'Missing permission: platform-requests.view')
  }
}

const WEB_PLATFORMS = new Set(['web', 'webui'])

function listBotOptions(ctx: Context): RequestBotOptionView[] {
  const seen = new Set<string>()
  const result: RequestBotOptionView[] = []
  for (const bot of ctx.satori.bots) {
    if (!bot.platform || !bot.selfId || WEB_PLATFORMS.has(bot.platform)) continue
    const key = `${bot.platform}:${bot.selfId}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({
      key,
      platform: bot.platform,
      selfId: bot.selfId,
      name: bot.user?.nick || bot.user?.name || bot.selfId,
      avatar: bot.user?.avatar || undefined,
      online: isBotOnline(bot)
    })
  }
  return result
}

export function apply(ctx: Context): void {
  ctx.permissions.define('platform-requests.view', {
    allow: 3,
    description: 'View pending friend/group requests and request handling rules.'
  })
  ctx.permissions.define('platform-requests.manage', {
    allow: 5,
    description: 'Approve or reject pending platform requests and edit handling rules.'
  })

  ctx.chatluna_webui.addEntry({
    baseUrl: import.meta.url,
    source: '../client/index.ts',
    bundle: '../dist/client.js'
  })

  const refresh = () => ctx.chatluna_webui.refresh('platform-requests.state')
  ctx.on('platform-requests/change', refresh)
  ctx.on('platform-requests/settled', refresh)
  ctx.on('bot-added', () => queueMicrotask(refresh))
  ctx.on('bot-removed', refresh)
  ctx.on('bot-status-updated', refresh)

  ctx.chatluna_webui.state('platform-requests.state', {
    get: async (_params, context): Promise<PlatformRequestsSnapshot> => {
      await requireView(ctx, context)
      const user = context?.user
      const canManage = user ? await hasPermission(ctx, user, 'platform-requests.manage') : true
      return {
        canView: true,
        canManage,
        hasDatabase: ctx.get('database') !== undefined,
        pending: ctx.chatluna_platform_requests.listPending(),
        rules: ctx.chatluna_platform_requests.listRules(),
        bots: listBotOptions(ctx)
      }
    }
  })

  ctx.chatluna_webui.action(
    'platform-requests.handle',
    {
      input: Schema.object({
        requestId: Schema.string().min(1).required(),
        approve: Schema.boolean().required(),
        comment: Schema.string().optional()
      })
    },
    async ({ requestId, approve, comment }, action) => {
      await requirePermission(ctx, action, 'platform-requests.manage')
      return ctx.chatluna_platform_requests.handle(requestId, approve, comment ?? '')
    }
  )

  ctx.chatluna_webui.action('platform-requests.rule.save', { input: RuleInput }, async (input, action) => {
    await requirePermission(ctx, action, 'platform-requests.manage')
    return ctx.chatluna_platform_requests.saveRule(input)
  })

  ctx.chatluna_webui.action(
    'platform-requests.rule.delete',
    { input: Schema.object({ id: Schema.string().min(1).required() }) },
    async ({ id }, action) => {
      await requirePermission(ctx, action, 'platform-requests.manage')
      return { ok: await ctx.chatluna_platform_requests.deleteRule(id) }
    }
  )

  ctx.chatluna_webui.action(
    'platform-requests.destinations',
    {
      readOnly: true,
      input: Schema.object({ bot: Schema.string().optional() })
    },
    async ({ bot }, action) => {
      await requirePermission(ctx, action, 'platform-requests.view')
      return { options: await ctx.chatluna_platform_requests.listDestinationOptions(bot) }
    }
  )
}
