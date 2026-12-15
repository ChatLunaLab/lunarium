import type { Context } from 'cordis'
import type { Dict } from 'cosmokit'
import Schema from 'schemastery'
import { ApiError } from '@chatluna/server'
import { type ActionContext, actionSubject, type StateContext } from '@chatluna/ui-server'
import type {} from '@chatluna/permission'
import type {} from '@chatluna/runtime-config'
import type {} from '@chatluna/ui-server'
import type {} from '@cordisjs/plugin-database'
import type { Entry } from 'chatluna-plugin-currency'
import type { Order, Product } from 'chatluna-plugin-currency-topup'
import type {
  CirculationRow,
  CurrencyAccountsSnapshot,
  CurrencyAccountView,
  CurrencyEntriesSnapshot,
  CurrencyEntryView,
  CurrencyMetaView,
  CurrencyOverviewView,
  CurrencyTopupOrdersSnapshot,
  CurrencyTopupOrderView,
  FlowWindowView,
  SourceFlowRow
} from './types'

export * from './types'

export const name = 'chatluna-currency-webui'
export const inject = ['chatluna_currency', 'chatluna_webui', 'chatluna_config', 'koishi', 'permissions']

const DAY_MS = 24 * 60 * 60_000
const REFRESH_EVENTS = ['currency/change', 'currency/topup', 'currency/topup-rejected']

function toEntryView(entry: Entry): CurrencyEntryView {
  return {
    id: entry.id,
    ...(entry.key ? { key: entry.key } : {}),
    ...(entry.ref ? { ref: entry.ref } : {}),
    account: entry.account,
    scope: entry.scope,
    currency: entry.currency,
    amount: entry.amount,
    status: entry.status,
    source: entry.source,
    ...(entry.reason ? { reason: entry.reason } : {}),
    detached: entry.detached,
    ...(entry.expiresAt ? { expiresAt: entry.expiresAt.getTime() } : {}),
    createdAt: entry.createdAt.getTime(),
    ...(entry.closedAt ? { closedAt: entry.closedAt.getTime() } : {})
  }
}

function toOrderView(order: Order): CurrencyTopupOrderView {
  return {
    id: order.id,
    provider: order.provider,
    ...(order.externalId ? { externalId: order.externalId } : {}),
    ...(order.account ? { account: order.account } : {}),
    ...(order.sku ? { sku: order.sku } : {}),
    fiat: order.fiat,
    ...(order.price !== undefined ? { price: order.price } : {}),
    ...(order.paid !== undefined ? { paid: order.paid } : {}),
    ...(order.grantCurrency ? { grantCurrency: order.grantCurrency } : {}),
    grantScope: order.grantScope,
    ...(order.grantAmount !== undefined ? { grantAmount: order.grantAmount } : {}),
    status: order.status,
    ...(order.entry ? { entry: order.entry } : {}),
    ...(order.note ? { note: order.note } : {}),
    ...(order.payload ? { payload: order.payload } : {}),
    createdAt: order.createdAt.getTime(),
    ...(order.paidAt ? { paidAt: order.paidAt.getTime() } : {}),
    ...(order.creditedAt ? { creditedAt: order.creditedAt.getTime() } : {})
  }
}

async function hasPermission(ctx: Context, user: string, permission: string): Promise<boolean> {
  const verdict = await ctx.permissions.evaluate(permission, {
    subject: { platform: 'webui', user }
  })
  return verdict.effect === 'allow'
}

async function requirePermission(ctx: Context, action: ActionContext, permission: string): Promise<void> {
  const subject = actionSubject(action)
  const verdict = await ctx.permissions.evaluate(permission, { subject })
  if (verdict.effect !== 'allow') {
    throw new ApiError('FORBIDDEN', `Missing permission: ${permission}`)
  }
}

async function requireStateView(ctx: Context, context?: StateContext): Promise<void> {
  if (!context?.user) return
  if (!(await hasPermission(ctx, context.user, 'currency.view'))) {
    throw new ApiError('FORBIDDEN', 'Missing permission: currency.view')
  }
}

function formatAdminReason(action: ActionContext, reason: string): string {
  const trimmed = reason.trim()
  return `[webui:${action.user}] ${trimmed}`
}

async function computeOverview(ctx: Context): Promise<CurrencyOverviewView> {
  const db = ctx.get('database')
  if (!db) {
    return { circulation: [], openHolds: { count: 0, total: 0 }, flows: [] }
  }

  const now = Date.now()
  const since30 = new Date(now - 30 * DAY_MS)
  const [balances, openHolds, settled30] = await Promise.all([
    db.get('chatluna_currency_balance', {}),
    db.get('chatluna_currency_entry', { status: 'held' }),
    db.get('chatluna_currency_entry', {
      status: 'settled',
      createdAt: { $gte: since30 }
    })
  ])

  const circMap = new Map<string, CirculationRow>()
  for (const row of balances) {
    if (!row.account.startsWith('user:')) continue
    const key = `${row.scope}\0${row.currency}`
    const item = circMap.get(key) ?? {
      scope: row.scope,
      currency: row.currency,
      total: 0,
      accounts: 0
    }
    item.total += row.value
    if (row.value > 0) item.accounts += 1
    circMap.set(key, item)
  }

  const circulation = [...circMap.values()].sort(
    (a, b) => a.scope.localeCompare(b.scope) || b.total - a.total || a.currency.localeCompare(b.currency)
  )

  const openTotal = openHolds.reduce((sum, row) => sum + Math.abs(row.amount), 0)

  const flows: FlowWindowView[] = [1, 7, 30].map((days) => {
    const cutoff = now - days * DAY_MS
    const bySource = new Map<string, SourceFlowRow>()
    for (const row of settled30) {
      if (row.createdAt.getTime() < cutoff) continue
      const item = bySource.get(row.source) ?? { source: row.source, inflow: 0, outflow: 0, net: 0 }
      if (row.amount >= 0) item.inflow += row.amount
      else item.outflow += Math.abs(row.amount)
      item.net += row.amount
      bySource.set(row.source, item)
    }
    return {
      days,
      rows: [...bySource.values()].sort(
        (a, b) => b.inflow + b.outflow - (a.inflow + a.outflow) || a.source.localeCompare(b.source)
      )
    }
  })

  return {
    circulation,
    openHolds: { count: openHolds.length, total: openTotal },
    flows
  }
}

async function listAccounts(ctx: Context, queryText: string): Promise<CurrencyAccountsSnapshot> {
  const db = ctx.get('database')
  if (!db) return { accounts: [] }
  const needle = queryText.trim().toLowerCase()
  const allBalances = await db.get('chatluna_currency_balance', {})

  const userLabels = new Map<string, string>()
  try {
    const users = (await (db as unknown as { get(table: string, q: object): Promise<Record<string, unknown>[]> }).get(
      'user',
      {}
    )) ?? []
    for (const u of users) {
      const id = u['id']
      const name = typeof u['name'] === 'string' && u['name'].trim() !== '' ? u['name'].trim() : undefined
      if (id !== undefined && name) {
        userLabels.set(`user:${String(id)}`, name)
      }
    }
  } catch {
    // user table may not exist in minimal setups
  }

  const byAccount = new Map<string, CurrencyAccountView>()
  for (const row of allBalances) {
    const existing = byAccount.get(row.account) ?? {
      account: row.account,
      ...(userLabels.has(row.account) ? { label: userLabels.get(row.account) } : {}),
      balances: []
    }
    existing.balances.push({
      scope: row.scope,
      currency: row.currency,
      value: row.value,
      updatedAt: row.updatedAt.getTime()
    })
    byAccount.set(row.account, existing)
  }

  // Also include matching Koishi users even if they currently have 0 balance rows.
  if (needle) {
    for (const [acc, label] of userLabels) {
      if (byAccount.has(acc)) continue
      if (acc.toLowerCase().includes(needle) || label.toLowerCase().includes(needle)) {
        byAccount.set(acc, { account: acc, label, balances: [] })
      }
    }
  }

  let list = [...byAccount.values()]
  if (needle) {
    list = list.filter(
      (item) =>
        item.account.toLowerCase().includes(needle) ||
        (item.label?.toLowerCase().includes(needle) ?? false)
    )
  }
  list.sort((a, b) => a.account.localeCompare(b.account))
  return { accounts: list.slice(0, 200) }
}

export function apply(ctx: Context): void {
  ctx.permissions.define('currency.view', {
    allow: 3,
    description: 'View currency balances, ledger entries, and top-up orders.'
  })
  ctx.permissions.define('currency.manage', {
    allow: 4,
    description: 'Grant/set currency balances, refund/reverse entries, and resolve top-up orders.'
  })

  ctx.chatluna_webui.addEntry({
    baseUrl: import.meta.url,
    source: '../client/index.ts',
    bundle: '../dist/client.js'
  })

  const refreshAll = (): void => {
    ctx.chatluna_webui.refresh('currency.meta')
    ctx.chatluna_webui.refresh('currency.overview')
    ctx.chatluna_webui.refresh('currency.accounts')
    ctx.chatluna_webui.refresh('currency.entries')
    ctx.chatluna_webui.refresh('currency.topup.orders')
  }

  ctx.chatluna_webui.state('currency.meta', {
    get: async (_params, context): Promise<CurrencyMetaView> => {
      const topup = ctx.get('chatluna_currency_topup')
      const user = context?.user
      const canView = user ? await hasPermission(ctx, user, 'currency.view') : true
      const canManage = user ? await hasPermission(ctx, user, 'currency.manage') : false
      return {
        defaultCurrency: ctx.chatluna_currency.config.defaultCurrency,
        names: { ...ctx.chatluna_currency.config.names },
        scope: ctx.chatluna_currency.config.scope,
        transfer: { ...ctx.chatluna_currency.config.transfer },
        topupEnabled: topup !== undefined,
        canView,
        canManage,
        providers: topup ? topup.listProviders() : [],
        products: topup ? topup.getProducts() : {}
      }
    },
    throttle: 1000,
    refreshOn: [...REFRESH_EVENTS, 'chatluna/config-change']
  })

  ctx.chatluna_webui.state('currency.overview', {
    get: async (_params, context): Promise<CurrencyOverviewView> => {
      await requireStateView(ctx, context)
      return computeOverview(ctx)
    },
    throttle: 1000,
    refreshOn: REFRESH_EVENTS
  })

  ctx.chatluna_webui.state('currency.accounts', {
    params: Schema.object({ q: Schema.string().default('') }),
    get: async ({ q }: { q: string }, context): Promise<CurrencyAccountsSnapshot> => {
      await requireStateView(ctx, context)
      return listAccounts(ctx, q ?? '')
    },
    throttle: 1000,
    refreshOn: REFRESH_EVENTS
  })

  ctx.chatluna_webui.state('currency.entries', {
    params: Schema.object({
      status: Schema.union(['held', 'settled', 'refunded'] as const),
      account: Schema.string(),
      currency: Schema.string(),
      scope: Schema.string(),
      source: Schema.string(),
      ref: Schema.string(),
      limit: Schema.natural().default(50),
      offset: Schema.natural().default(0)
    }),
    get: async (
      params: {
        status?: 'held' | 'settled' | 'refunded'
        account?: string
        currency?: string
        scope?: string
        source?: string
        ref?: string
        limit?: number
        offset?: number
      },
      context
    ): Promise<CurrencyEntriesSnapshot> => {
      await requireStateView(ctx, context)
      const res = await ctx.chatluna_currency.entries(
        {
          ...(params.status ? { status: params.status } : {}),
          ...(params.account ? { account: params.account } : {}),
          ...(params.currency ? { currency: params.currency } : {}),
          ...(params.scope !== undefined && params.scope !== '' ? { scope: params.scope } : {}),
          ...(params.source ? { source: params.source } : {}),
          ...(params.ref ? { ref: params.ref } : {})
        },
        { limit: params.limit ?? 50, offset: params.offset ?? 0 }
      )
      return { rows: res.rows.map(toEntryView), total: res.total }
    },
    throttle: 1000,
    refreshOn: REFRESH_EVENTS
  })

  ctx.chatluna_webui.action(
    'currency.grant',
    {
      input: Schema.object({
        account: Schema.string().min(1).required(),
        amount: Schema.natural().min(1).required(),
        currency: Schema.string(),
        scope: Schema.string(),
        reason: Schema.string().min(1).required()
      })
    },
    async (input, action) => {
      await requirePermission(ctx, action, 'currency.manage')
      try {
        await ctx.chatluna_currency.gain(input.account, input.amount, {
          ...(input.currency ? { currency: input.currency } : {}),
          ...(input.scope !== undefined ? { scope: input.scope } : {}),
          source: 'admin:webui',
          reason: formatAdminReason(action, input.reason)
        })
      } catch (error) {
        throw new ApiError('INVALID_ARGUMENT', error instanceof Error ? error.message : String(error))
      }
      return { ok: true as const }
    }
  )

  ctx.chatluna_webui.action(
    'currency.deduct',
    {
      input: Schema.object({
        account: Schema.string().min(1).required(),
        amount: Schema.natural().min(1).required(),
        currency: Schema.string(),
        scope: Schema.string(),
        reason: Schema.string().min(1).required()
      })
    },
    async (input, action) => {
      await requirePermission(ctx, action, 'currency.manage')
      try {
        const ok = await ctx.chatluna_currency.cost(input.account, input.amount, {
          ...(input.currency ? { currency: input.currency } : {}),
          ...(input.scope !== undefined ? { scope: input.scope } : {}),
          source: 'admin:webui',
          reason: formatAdminReason(action, input.reason)
        })
        if (!ok) {
          throw new ApiError('INVALID_ARGUMENT', '用户余额不足，无法扣除。')
        }
      } catch (error) {
        if (error instanceof ApiError) throw error
        throw new ApiError('INVALID_ARGUMENT', error instanceof Error ? error.message : String(error))
      }
      return { ok: true as const }
    }
  )

  ctx.chatluna_webui.action(
    'currency.settings.save',
    {
      input: Schema.object({
        defaultCurrency: Schema.string().min(1).required(),
        names: Schema.dict(Schema.string()).required(),
        scope: Schema.union(['global', 'guild'] as const).required(),
        transfer: Schema.object({
          enabled: Schema.boolean().required(),
          tax: Schema.number().min(0).max(0.999999).required()
        }).required()
      })
    },
    async (input, action) => {
      await requirePermission(ctx, action, 'currency.manage')
      const configService = ctx.chatluna_config
      const id = configService.idOf('chatluna-plugin-currency', 'currency-core')
      const entry = configService.entry(id)
      const currentConfig = entry?.config ?? {}
      const nextNames: Dict<string> = {}
      for (const [code, display] of Object.entries(input.names)) {
        const k = code.trim()
        const v = display.trim()
        if (k && v) nextNames[k] = v
      }
      await configService.change({
        id,
        options: {
          name: entry?.name ?? 'chatluna-plugin-currency',
          config: {
            ...currentConfig,
            defaultCurrency: input.defaultCurrency.trim(),
            names: nextNames,
            scope: input.scope,
            transfer: {
              enabled: input.transfer.enabled,
              tax: input.transfer.tax
            }
          }
        },
        by: action.user,
        reason: 'update currency settings'
      })
      ctx.chatluna_webui.refresh('currency.meta')
      return { ok: true as const }
    }
  )

  ctx.chatluna_webui.action(
    'currency.set',
    {
      input: Schema.object({
        account: Schema.string().min(1).required(),
        value: Schema.natural().required(),
        currency: Schema.string(),
        scope: Schema.string(),
        reason: Schema.string().min(1).required()
      })
    },
    async (input, action) => {
      await requirePermission(ctx, action, 'currency.manage')
      try {
        await ctx.chatluna_currency.set(input.account, input.value, {
          ...(input.currency ? { currency: input.currency } : {}),
          ...(input.scope !== undefined ? { scope: input.scope } : {}),
          source: 'admin:webui',
          reason: formatAdminReason(action, input.reason)
        })
      } catch (error) {
        throw new ApiError('INVALID_ARGUMENT', error instanceof Error ? error.message : String(error))
      }
      return { ok: true as const }
    }
  )

  ctx.chatluna_webui.action(
    'currency.refund',
    {
      input: Schema.object({
        entryId: Schema.string().min(1).required(),
        reason: Schema.string()
      })
    },
    async (input, action) => {
      await requirePermission(ctx, action, 'currency.manage')
      const ok = await ctx.chatluna_currency.refund(
        input.entryId,
        formatAdminReason(action, input.reason ?? 'manual refund')
      )
      return { ok }
    }
  )

  ctx.chatluna_webui.action(
    'currency.reverse',
    {
      input: Schema.object({
        entryId: Schema.string().min(1).required(),
        reason: Schema.string().min(1).required()
      })
    },
    async (input, action) => {
      await requirePermission(ctx, action, 'currency.manage')
      const ok = await ctx.chatluna_currency.reverse(input.entryId, formatAdminReason(action, input.reason))
      return { ok }
    }
  )

  ctx.inject(['chatluna_currency_topup'], (topupCtx) => {
    refreshAll()

    topupCtx.chatluna_webui.state('currency.topup.orders', {
      params: Schema.object({
        status: Schema.union(['pending', 'paid', 'credited', 'expired', 'rejected'] as const),
        provider: Schema.string(),
        account: Schema.string(),
        limit: Schema.natural().default(50),
        offset: Schema.natural().default(0)
      }),
      get: async (
        params: {
          status?: 'pending' | 'paid' | 'credited' | 'expired' | 'rejected'
          provider?: string
          account?: string
          limit?: number
          offset?: number
        },
        context
      ): Promise<CurrencyTopupOrdersSnapshot> => {
        await requireStateView(topupCtx, context)
        const res = await topupCtx.chatluna_currency_topup.orders(
          {
            ...(params.status ? { status: params.status } : {}),
            ...(params.provider ? { provider: params.provider } : {}),
            ...(params.account ? { account: params.account } : {})
          },
          { limit: params.limit ?? 50, offset: params.offset ?? 0 }
        )
        return { rows: res.rows.map(toOrderView), total: res.total }
      },
      throttle: 1000,
      refreshOn: REFRESH_EVENTS
    })

    topupCtx.chatluna_webui.action(
      'currency.topup.resolve',
      {
        input: Schema.object({
          orderId: Schema.string().min(1).required(),
          account: Schema.string(),
          sku: Schema.string(),
          grantAmount: Schema.natural(),
          grantCurrency: Schema.string(),
          grantScope: Schema.string(),
          note: Schema.string()
        })
      },
      async (input, action) => {
        await requirePermission(topupCtx, action, 'currency.manage')
        try {
          const order = await topupCtx.chatluna_currency_topup.resolve(input.orderId, {
            ...(input.account ? { account: input.account } : {}),
            ...(input.sku ? { sku: input.sku } : {}),
            ...(input.grantAmount ? { grantAmount: input.grantAmount } : {}),
            ...(input.grantCurrency ? { grantCurrency: input.grantCurrency } : {}),
            ...(input.grantScope !== undefined ? { grantScope: input.grantScope } : {}),
            note: formatAdminReason(action, input.note ?? 'resolved in WebUI')
          })
          return { order: toOrderView(order) }
        } catch (error) {
          throw new ApiError('INVALID_ARGUMENT', error instanceof Error ? error.message : String(error))
        }
      }
    )

    topupCtx.chatluna_webui.action(
      'currency.topup.retry',
      {
        input: Schema.object({
          orderId: Schema.string().min(1).required()
        })
      },
      async (input, action) => {
        await requirePermission(topupCtx, action, 'currency.manage')
        try {
          const order = await topupCtx.chatluna_currency_topup.retry(input.orderId)
          return { order: toOrderView(order) }
        } catch (error) {
          throw new ApiError('INVALID_ARGUMENT', error instanceof Error ? error.message : String(error))
        }
      }
    )

    topupCtx.chatluna_webui.action(
      'currency.topup.products.save',
      {
        input: Schema.object({
          products: Schema.dict(Schema.any()).required()
        })
      },
      async (input, action) => {
        await requirePermission(topupCtx, action, 'currency.manage')
        const configService = topupCtx.chatluna_config
        const id = configService.idOf('chatluna-plugin-currency-topup', 'currency-topup')
        const entry = configService.entry(id)
        const currentConfig = entry?.config ?? {}
        await configService.change({
          id,
          options: {
            name: entry?.name ?? 'chatluna-plugin-currency-topup',
            config: { ...currentConfig, products: input.products as Dict<Product> }
          },
          by: action.user,
          reason: 'update currency topup products'
        })
        return { ok: true as const }
      }
    )
  })
}
