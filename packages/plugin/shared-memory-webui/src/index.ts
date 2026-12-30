import type { Context } from 'cordis'
import Schema from 'schemastery'
import { isBotOnline } from '@chatluna/satori'
import { ApiError } from '@chatluna/server'
import { type ActionContext, actionSubject, type StateContext } from '@chatluna/ui-server'
import type {} from '@chatluna/permission'
import type {} from '@chatluna/preset'
import type {} from '@chatluna/ui-server'
import type {} from 'chatluna-plugin-shared-memory'
import type { BotOptionView, PresetOptionView, SharedMemorySnapshot } from './types'

export * from './types'

export const name = 'chatluna-shared-memory-webui'
export const inject = ['chatluna:shared_memory', 'chatluna:webui', 'permissions', 'satori']

const TargetInput = Schema.object({
  kind: Schema.union([Schema.const('guild' as const), Schema.const('direct' as const)]).required(),
  platform: Schema.string().min(1).required(),
  id: Schema.string().min(1).required()
})

const GroupInput = Schema.object({
  id: Schema.string().min(1).required(),
  name: Schema.string().default(''),
  enabled: Schema.boolean().default(true),
  bots: Schema.array(Schema.string().min(1)).default([]),
  preset: Schema.string().optional(),
  scopeMode: Schema.union([Schema.const('explicit' as const), Schema.const('all-matched' as const)]).default(
    'explicit'
  ),
  targets: Schema.array(TargetInput).default([]),
  shares: Schema.object({
    memory: Schema.boolean().default(true),
    characterMemory: Schema.boolean().default(true),
    impression: Schema.boolean().default(true)
  }).default({ memory: true, characterMemory: true, impression: true }),
  failoverDelivery: Schema.boolean().default(false)
})

const AccountInput = Schema.object({
  platform: Schema.string().min(1).required(),
  selfId: Schema.string().optional(),
  userId: Schema.string().min(1).required()
})

const BindingInput = Schema.object({
  id: Schema.string().min(1).required(),
  label: Schema.string().optional(),
  canonicalPlatform: Schema.string().min(1).required(),
  canonicalUserId: Schema.string().min(1).required(),
  accounts: Schema.array(AccountInput).default([])
})

const StrategyInput = Schema.union([
  Schema.const('merge-keep-target' as const),
  Schema.const('merge-keep-source' as const),
  Schema.const('replace' as const)
]).default('merge-keep-target')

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
  if (!(await hasPermission(ctx, context.user, 'shared-memory.view'))) {
    throw new ApiError('FORBIDDEN', 'Missing permission: shared-memory.view')
  }
}

const WEB_PLATFORMS = new Set(['web', 'webui'])

function listBotOptions(ctx: Context): BotOptionView[] {
  const seen = new Set<string>()
  const result: BotOptionView[] = []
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

function listPresetOptions(ctx: Context): PresetOptionView[] {
  const presets = ctx.get('chatluna:presets')
  if (!presets) return []
  return presets.list().map((preset) => ({ id: preset.id, name: preset.name || preset.id }))
}

export function apply(ctx: Context): void {
  ctx.permissions.define('shared-memory.view', {
    allow: 3,
    description: 'View multi-bot memory sharing groups, cross-account user bindings, and migration previews.'
  })
  ctx.permissions.define('shared-memory.manage', {
    allow: 5,
    description: 'Edit multi-bot memory sharing groups, user bindings, and adopt or migrate stored memories.'
  })

  ctx.chatluna.webui.addEntry({
    baseUrl: import.meta.url,
    source: '../client/index.ts',
    bundle: '../dist/client.js'
  })

  const refresh = () => ctx.chatluna.webui.refresh('shared-memory.state')
  ctx.on('shared-memory/change', refresh)
  ctx.on('bot-added', () => queueMicrotask(refresh))
  ctx.on('bot-removed', refresh)
  ctx.on('bot-status-updated', refresh)
  ctx.on('presets/change', refresh)

  ctx.chatluna.webui.state('shared-memory.state', {
    get: async (_params, context): Promise<SharedMemorySnapshot> => {
      await requireView(ctx, context)
      const user = context?.user
      const canManage = user ? await hasPermission(ctx, user, 'shared-memory.manage') : true
      return {
        canView: true,
        canManage,
        hasDatabase: ctx.get('database') !== undefined,
        groups: ctx.chatluna.shared_memory.listGroups(),
        userBindings: ctx.chatluna.shared_memory.listUserBindings(),
        bots: listBotOptions(ctx),
        presets: listPresetOptions(ctx)
      }
    }
  })

  ctx.chatluna.webui.action('shared-memory.group.save', { input: GroupInput }, async (input, action) => {
    await requirePermission(ctx, action, 'shared-memory.manage')
    return ctx.chatluna.shared_memory.saveGroup(input)
  })

  ctx.chatluna.webui.action(
    'shared-memory.group.delete',
    { input: Schema.object({ id: Schema.string().min(1).required() }) },
    async ({ id }, action) => {
      await requirePermission(ctx, action, 'shared-memory.manage')
      return { ok: await ctx.chatluna.shared_memory.deleteGroup(id) }
    }
  )

  ctx.chatluna.webui.action('shared-memory.binding.save', { input: BindingInput }, async (input, action) => {
    await requirePermission(ctx, action, 'shared-memory.manage')
    return ctx.chatluna.shared_memory.saveUserBinding(input)
  })

  ctx.chatluna.webui.action(
    'shared-memory.binding.delete',
    { input: Schema.object({ id: Schema.string().min(1).required() }) },
    async ({ id }, action) => {
      await requirePermission(ctx, action, 'shared-memory.manage')
      return { ok: await ctx.chatluna.shared_memory.deleteUserBinding(id) }
    }
  )

  ctx.chatluna.webui.action(
    'shared-memory.adoption.preview',
    {
      readOnly: true,
      input: Schema.object({
        groupId: Schema.string().min(1).required(),
        target: TargetInput.required(),
        presetId: Schema.string().optional()
      })
    },
    async ({ groupId, target, presetId }, action) => {
      await requirePermission(ctx, action, 'shared-memory.view')
      return ctx.chatluna.shared_memory.previewAdoption(groupId, target, presetId || undefined)
    }
  )

  ctx.chatluna.webui.action(
    'shared-memory.adoption.apply',
    {
      input: Schema.object({
        groupId: Schema.string().min(1).required(),
        target: TargetInput.required(),
        sourceBot: Schema.string().min(1).required(),
        presetId: Schema.string().optional(),
        strategy: StrategyInput,
        removeSource: Schema.boolean().default(false)
      })
    },
    async (input, action) => {
      await requirePermission(ctx, action, 'shared-memory.manage')
      return ctx.chatluna.shared_memory.adoptChatData(input)
    }
  )

  ctx.chatluna.webui.action(
    'shared-memory.binding.preview',
    {
      readOnly: true,
      input: Schema.object({
        bindingId: Schema.string().min(1).required(),
        presetId: Schema.string().min(1).required()
      })
    },
    async ({ bindingId, presetId }, action) => {
      await requirePermission(ctx, action, 'shared-memory.view')
      return ctx.chatluna.shared_memory.previewBindingAdoption(bindingId, presetId)
    }
  )

  ctx.chatluna.webui.action(
    'shared-memory.binding.apply',
    {
      input: Schema.object({
        bindingId: Schema.string().min(1).required(),
        presetId: Schema.string().min(1).required(),
        sourceAccount: AccountInput.required(),
        strategy: StrategyInput,
        removeSource: Schema.boolean().default(false)
      })
    },
    async (input, action) => {
      await requirePermission(ctx, action, 'shared-memory.manage')
      return ctx.chatluna.shared_memory.adoptBindingData(input)
    }
  )
}
