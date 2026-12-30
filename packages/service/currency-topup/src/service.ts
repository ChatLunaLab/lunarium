import { type Context, Service } from 'cordis'
import type { Dict } from 'cosmokit'
import { $ } from '@cordisjs/database'
import type { Request, Response } from '@cordisjs/server'
import type {} from '@cordisjs/timer'
import { loggerOf } from '@chatluna/utils'
import { ACCOUNT_RE, assertAccount, assertConcreteCurrency, assertPositiveInt, uuidv7 } from 'chatluna-plugin-currency'
import type { Config } from './config'
import { extendDatabase } from './database'
import {
  type Checkout,
  type Order,
  type Product,
  type Receipt,
  type ResolveOrderPatch,
  TopupError,
  type TopupOrderFilter,
  type TopupOrdersPage,
  type TopupProvider,
  type TopupRequest
} from './types'

const MAX_BODY_BYTES = 64 * 1024

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed || trimmed === '/') return '/currency/topup'
  const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withLead.endsWith('/') ? withLead.slice(0, -1) : withLead
}

function serializePayload(payload: unknown): string {
  if (typeof payload === 'string') return payload
  try {
    return JSON.stringify(payload)
  } catch {
    return String(payload)
  }
}

export class CurrencyTopupService extends Service {
  private readonly providers = new Map<string, TopupProvider>()
  private readonly inflight = new Map<string, Promise<unknown>>()

  constructor(
    ctx: Context,
    public readonly config: Config
  ) {
    super(ctx, 'chatluna:currency_topup')
  }

  async [Service.init](): Promise<void> {
    extendDatabase(this.ctx)
    this.mountRoutes()
    await this.reconcile()
    if (this.config.reconcileInterval > 0) {
      this.ctx.inject(['std:timer'], (tCtx) => {
        tCtx.std.timer.interval(() => {
          void this.reconcile().catch((err) => {
            loggerOf(this.ctx).warn('currency topup reconcile failed: %o', err)
          })
        }, this.config.reconcileInterval)
      })
    }
  }

  provider(provider: TopupProvider): () => void {
    if (!provider.name || !/^[a-z0-9_-]+$/i.test(provider.name)) {
      throw new TypeError(`Invalid topup provider name: ${String(provider.name)}`)
    }
    if (this.providers.has(provider.name)) {
      throw new Error(`Topup provider already registered: ${provider.name}`)
    }
    this.providers.set(provider.name, provider)
    const dispose = (): void => {
      if (this.providers.get(provider.name) === provider) {
        this.providers.delete(provider.name)
      }
    }
    this.ctx.effect(() => dispose)
    return dispose
  }

  listProviders(): string[] {
    return [...this.providers.keys()].sort()
  }

  getProducts(): Dict<Product> {
    return { ...this.config.products }
  }

  async create(account: string, sku: string, providerName?: string): Promise<{ order: Order; checkout?: Checkout }> {
    assertAccount(account)
    const product = this.config.products[sku]
    if (!product) {
      throw new TopupError(404, `Unknown product SKU: ${sku}`)
    }
    assertPositiveInt(product.grant.amount, 'product.grant.amount')
    assertConcreteCurrency(product.grant.currency)

    const resolvedProviderName = providerName || this.config.provider
    const provider = this.providers.get(resolvedProviderName)
    if (!provider) {
      throw new TopupError(404, `Unknown topup provider: ${resolvedProviderName}`)
    }

    const now = new Date()
    const order: Order = {
      id: uuidv7(),
      provider: provider.name,
      account,
      sku,
      fiat: product.fiat,
      price: product.price,
      grantCurrency: product.grant.currency,
      grantScope: product.grant.scope ?? '',
      grantAmount: product.grant.amount,
      status: 'pending',
      createdAt: now
    }
    await this.ctx.database.create('chatluna_currency_topup_order', order)

    const checkout = provider.checkout ? await provider.checkout(order) : undefined
    return checkout ? { order, checkout } : { order }
  }

  async handleWebhook(providerName: string, request: TopupRequest): Promise<{ status: number; body: string | object }> {
    const provider = this.providers.get(providerName)
    if (!provider) {
      return { status: 404, body: { ok: false, error: `Unknown provider: ${providerName}` } }
    }

    let receipt: Receipt
    try {
      receipt = await provider.receive(request)
    } catch (error) {
      if (
        error instanceof TopupError ||
        (error instanceof Error &&
          error.name === 'TopupError' &&
          typeof (error as Error & { status?: unknown }).status === 'number')
      ) {
        const status = (error as Error & { status: number }).status
        return { status, body: { ok: false, error: error.message } }
      }
      loggerOf(this.ctx).warn('topup provider %s receive error: %o', providerName, error)
      return { status: 500, body: { ok: false, error: 'Internal provider error' } }
    }

    const dedupeKey = `${provider.name}:${receipt.externalId}`
    const existingFlight = this.inflight.get(dedupeKey)
    if (existingFlight) {
      await existingFlight.catch(() => {})
      return this.ack(provider, 'duplicate')
    }

    const work = this.processReceipt(provider, receipt)
    this.inflight.set(dedupeKey, work)
    try {
      const outcome = await work
      return this.ack(provider, outcome.result, outcome.order)
    } finally {
      this.inflight.delete(dedupeKey)
    }
  }

  private ack(
    provider: TopupProvider,
    result: 'credited' | 'duplicate' | 'rejected',
    order?: Order
  ): { status: number; body: string | object } {
    if (provider.acknowledge) {
      return provider.acknowledge(result, order)
    }
    return {
      status: 200,
      body: {
        ok: true,
        ...(order ? { order: order.id } : {}),
        status: result
      }
    }
  }

  private async processReceipt(
    provider: TopupProvider,
    receipt: Receipt
  ): Promise<{ result: 'credited' | 'duplicate' | 'rejected'; order?: Order }> {
    // Step 3: Deduplicate by (provider, externalId)
    const existingByExt = await this.ctx.database.get('chatluna_currency_topup_order', {
      provider: provider.name,
      externalId: receipt.externalId
    })
    const dup = existingByExt[0]
    if (dup && (dup.status === 'paid' || dup.status === 'credited' || dup.status === 'rejected')) {
      return { result: 'duplicate', order: dup }
    }

    const now = new Date()
    const payloadStr = serializePayload(receipt.payload)
    let pendingOrder: Order | undefined

    if (receipt.order) {
      const rows = await this.ctx.database.get('chatluna_currency_topup_order', { id: receipt.order })
      pendingOrder = rows[0]
      if (!pendingOrder) {
        const rejected = await this.saveRejected(provider.name, receipt, payloadStr, `Unknown order: ${receipt.order}`)
        return { result: 'rejected', order: rejected }
      }
      if (pendingOrder.status === 'paid' || pendingOrder.status === 'credited') {
        return { result: 'duplicate', order: pendingOrder }
      }
      if (pendingOrder.status === 'rejected') {
        return { result: 'duplicate', order: pendingOrder }
      }
      // Pending or expired pending order can be paid; validate account, fiat, paid >= price
      if (receipt.account && pendingOrder.account && receipt.account !== pendingOrder.account) {
        const rejected = await this.markOrderRejected(
          pendingOrder,
          receipt,
          payloadStr,
          `Account mismatch: expected ${pendingOrder.account}, got ${receipt.account}`
        )
        return { result: 'rejected', order: rejected }
      }
      if (receipt.fiat !== pendingOrder.fiat) {
        const rejected = await this.markOrderRejected(
          pendingOrder,
          receipt,
          payloadStr,
          `Fiat mismatch: expected ${pendingOrder.fiat}, got ${receipt.fiat}`
        )
        return { result: 'rejected', order: rejected }
      }
      if (pendingOrder.price !== undefined && receipt.paid < pendingOrder.price) {
        const rejected = await this.markOrderRejected(
          pendingOrder,
          receipt,
          payloadStr,
          `Underpaid: expected >= ${pendingOrder.price}, got ${receipt.paid}`
        )
        return { result: 'rejected', order: rejected }
      }
    }

    const account = pendingOrder?.account ?? receipt.account
    if (!account || !ACCOUNT_RE.test(account)) {
      const rejected = pendingOrder
        ? await this.markOrderRejected(
            pendingOrder,
            receipt,
            payloadStr,
            `Invalid or missing account: ${String(account)}`
          )
        : await this.saveRejected(provider.name, receipt, payloadStr, `Invalid or missing account: ${String(account)}`)
      return { result: 'rejected', order: rejected }
    }

    const sku = receipt.sku ?? pendingOrder?.sku
    let grantCurrency: string | undefined
    let grantScope = ''
    let grantAmount: number | undefined

    if (sku) {
      const product = this.config.products[sku]
      if (!product) {
        const rejected = pendingOrder
          ? await this.markOrderRejected(pendingOrder, receipt, payloadStr, `Unknown SKU: ${sku}`)
          : await this.saveRejected(provider.name, receipt, payloadStr, `Unknown SKU: ${sku}`)
        return { result: 'rejected', order: rejected }
      }
      if (receipt.fiat !== product.fiat || receipt.paid < product.price) {
        const rejected = pendingOrder
          ? await this.markOrderRejected(
              pendingOrder,
              receipt,
              payloadStr,
              `Payment mismatch for SKU ${sku}: expected ${product.price} ${product.fiat}, got ${receipt.paid} ${receipt.fiat}`
            )
          : await this.saveRejected(
              provider.name,
              receipt,
              payloadStr,
              `Payment mismatch for SKU ${sku}: expected ${product.price} ${product.fiat}, got ${receipt.paid} ${receipt.fiat}`
            )
        return { result: 'rejected', order: rejected }
      }
      grantCurrency = product.grant.currency
      grantScope = product.grant.scope ?? ''
      grantAmount = product.grant.amount
    } else if (receipt.grant) {
      grantCurrency = receipt.grant.currency
      grantScope = receipt.grant.scope ?? ''
      grantAmount = receipt.grant.amount
    } else if (pendingOrder?.grantCurrency && pendingOrder.grantAmount) {
      grantCurrency = pendingOrder.grantCurrency
      grantScope = pendingOrder.grantScope
      grantAmount = pendingOrder.grantAmount
    } else {
      const rejected = pendingOrder
        ? await this.markOrderRejected(pendingOrder, receipt, payloadStr, 'Neither sku nor trusted grant provided')
        : await this.saveRejected(provider.name, receipt, payloadStr, 'Neither sku nor trusted grant provided')
      return { result: 'rejected', order: rejected }
    }

    try {
      assertPositiveInt(grantAmount, 'grantAmount')
      assertConcreteCurrency(grantCurrency)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      const rejected = pendingOrder
        ? await this.markOrderRejected(pendingOrder, receipt, payloadStr, msg)
        : await this.saveRejected(provider.name, receipt, payloadStr, msg)
      return { result: 'rejected', order: rejected }
    }

    const baseOrder: Order = pendingOrder
      ? {
          ...pendingOrder,
          externalId: receipt.externalId,
          account,
          ...(sku ? { sku } : {}),
          fiat: receipt.fiat,
          paid: receipt.paid,
          grantCurrency,
          grantScope,
          grantAmount,
          payload: payloadStr
        }
      : {
          id: uuidv7(),
          provider: provider.name,
          externalId: receipt.externalId,
          account,
          ...(sku ? { sku } : {}),
          fiat: receipt.fiat,
          paid: receipt.paid,
          grantCurrency,
          grantScope,
          grantAmount,
          status: 'paid',
          payload: payloadStr,
          createdAt: now,
          paidAt: now
        }

    // Step 5: currency/before-topup hook (can modify grant.amount, cannot reject)
    const draft = {
      order: baseOrder,
      receipt,
      grant: {
        currency: grantCurrency,
        scope: grantScope,
        amount: grantAmount
      }
    }
    try {
      await this.ctx.serial('currency/before-topup', draft)
    } catch (error) {
      loggerOf(this.ctx).warn('currency/before-topup listener error: %o', error)
    }
    const finalAmount =
      Number.isSafeInteger(draft.grant.amount) && draft.grant.amount > 0 ? draft.grant.amount : grantAmount

    // Step 6: Persist paid order, then credit ledger
    const paidOrder: Order = {
      ...baseOrder,
      grantCurrency: draft.grant.currency,
      grantScope: draft.grant.scope,
      grantAmount: finalAmount,
      status: 'paid',
      paidAt: now
    }

    if (pendingOrder) {
      await this.ctx.database.set(
        'chatluna_currency_topup_order',
        { id: pendingOrder.id },
        {
          externalId: paidOrder.externalId,
          account: paidOrder.account,
          sku: paidOrder.sku,
          fiat: paidOrder.fiat,
          paid: paidOrder.paid,
          grantCurrency: paidOrder.grantCurrency,
          grantScope: paidOrder.grantScope,
          grantAmount: paidOrder.grantAmount,
          status: 'paid',
          payload: paidOrder.payload,
          paidAt: now
        }
      )
    } else {
      await this.ctx.database.create('chatluna_currency_topup_order', paidOrder)
    }

    const credited = await this.creditOrder(paidOrder, true)
    return { result: 'credited', order: credited }
  }

  private async saveRejected(provider: string, receipt: Receipt, payload: string, note: string): Promise<Order> {
    const now = new Date()
    const order: Order = {
      id: uuidv7(),
      provider,
      externalId: receipt.externalId,
      ...(receipt.account ? { account: receipt.account } : {}),
      ...(receipt.sku ? { sku: receipt.sku } : {}),
      fiat: receipt.fiat,
      paid: receipt.paid,
      grantScope: receipt.grant?.scope ?? '',
      ...(receipt.grant?.currency ? { grantCurrency: receipt.grant.currency } : {}),
      ...(receipt.grant?.amount ? { grantAmount: receipt.grant.amount } : {}),
      status: 'rejected',
      note,
      payload,
      createdAt: now,
      paidAt: now
    }
    await this.ctx.database.create('chatluna_currency_topup_order', order)
    this.emitRejected(order)
    return order
  }

  private async markOrderRejected(order: Order, receipt: Receipt, payload: string, note: string): Promise<Order> {
    const now = new Date()
    const updated: Order = {
      ...order,
      externalId: receipt.externalId,
      paid: receipt.paid,
      status: 'rejected',
      note,
      payload,
      paidAt: now
    }
    await this.ctx.database.set(
      'chatluna_currency_topup_order',
      { id: order.id },
      {
        externalId: receipt.externalId,
        paid: receipt.paid,
        status: 'rejected',
        note,
        payload,
        paidAt: now
      }
    )
    this.emitRejected(updated)
    return updated
  }

  private emitRejected(order: Order): void {
    try {
      this.ctx.emit('currency/topup-rejected', order)
    } catch (error) {
      loggerOf(this.ctx).warn('currency/topup-rejected listener error: %o', error)
    }
  }

  async creditOrder(order: Order, emitOnFresh: boolean): Promise<Order> {
    if (!order.account || !order.grantCurrency || !order.grantAmount) {
      throw new TopupError(400, `Order ${order.id} is missing account or grant details`)
    }
    const key = `topup:${order.id}`
    const applied = await this.ctx.chatluna.currency.gain(order.account, order.grantAmount, {
      currency: order.grantCurrency,
      scope: order.grantScope,
      source: `topup:${order.provider}`,
      reason: order.note ?? (order.sku ? `topup ${order.sku}` : 'topup'),
      key
    })
    const entry = await this.ctx.chatluna.currency.entry({ key })
    const now = new Date()
    const credited: Order = {
      ...order,
      status: 'credited',
      ...(entry ? { entry: entry.id } : {}),
      creditedAt: now
    }
    await this.ctx.database.set(
      'chatluna_currency_topup_order',
      { id: order.id },
      {
        status: 'credited',
        ...(entry ? { entry: entry.id } : {}),
        creditedAt: now
      }
    )
    if (applied && emitOnFresh && entry) {
      try {
        this.ctx.emit('currency/topup', credited, entry)
      } catch (error) {
        loggerOf(this.ctx).warn('currency/topup listener error: %o', error)
      }
    }
    return credited
  }

  async reconcile(): Promise<{ credited: number; expired: number }> {
    let credited = 0
    let expired = 0

    const paidOrders = await this.ctx.database.get('chatluna_currency_topup_order', {
      status: 'paid'
    })
    for (const order of paidOrders) {
      try {
        await this.creditOrder(order, false)
        credited += 1
      } catch (error) {
        loggerOf(this.ctx).warn('failed to reconcile paid order %s: %o', order.id, error)
      }
    }

    if (this.config.orderTtl > 0) {
      const cutoff = new Date(Date.now() - this.config.orderTtl)
      const pendingOrders = await this.ctx.database.get('chatluna_currency_topup_order', {
        status: 'pending',
        createdAt: { $lte: cutoff }
      })
      for (const order of pendingOrders) {
        await this.ctx.database.set(
          'chatluna_currency_topup_order',
          { id: order.id, status: 'pending' },
          { status: 'expired' }
        )
        expired += 1
      }
    }

    return { credited, expired }
  }

  async orders(filter: TopupOrderFilter = {}, page: TopupOrdersPage = {}): Promise<{ rows: Order[]; total: number }> {
    const query: Record<string, unknown> = {}
    if (filter.provider !== undefined) query['provider'] = filter.provider
    if (filter.status !== undefined) query['status'] = filter.status
    if (filter.account !== undefined) query['account'] = filter.account
    if (filter.sku !== undefined) query['sku'] = filter.sku
    if (filter.since !== undefined || filter.until !== undefined) {
      const range: Record<string, Date> = {}
      if (filter.since !== undefined) range['$gte'] = filter.since
      if (filter.until !== undefined) range['$lte'] = filter.until
      query['createdAt'] = range
    }

    const limit = Math.min(Math.max(page.limit ?? 50, 1), 500)
    const offset = Math.max(page.offset ?? 0, 0)

    const [rows, total] = await Promise.all([
      this.ctx.database
        .select('chatluna_currency_topup_order', query)
        .orderBy('createdAt', 'desc')
        .offset(offset)
        .limit(limit)
        .execute(),
      this.ctx.database.eval('chatluna_currency_topup_order', (row) => $.count(row.id), query)
    ])
    return { rows, total: Number(total) || 0 }
  }

  async resolve(orderId: string, patch: ResolveOrderPatch): Promise<Order> {
    const [order] = await this.ctx.database.get('chatluna_currency_topup_order', { id: orderId })
    if (!order) throw new TopupError(404, `Order not found: ${orderId}`)
    if (order.status !== 'rejected') {
      throw new TopupError(409, `Only rejected orders can be resolved (current status: ${order.status})`)
    }

    const account = patch.account ?? order.account
    if (!account) throw new TopupError(400, 'account is required to resolve order')
    assertAccount(account)

    const sku = patch.sku ?? order.sku
    const product = sku ? this.config.products[sku] : undefined
    const grantCurrency = patch.grantCurrency ?? product?.grant.currency ?? order.grantCurrency
    const grantScope = patch.grantScope ?? product?.grant.scope ?? order.grantScope ?? ''
    const grantAmount = patch.grantAmount ?? product?.grant.amount ?? order.grantAmount

    if (!grantCurrency || !grantAmount) {
      throw new TopupError(400, 'grantCurrency and grantAmount (or a valid sku) are required')
    }
    assertPositiveInt(grantAmount, 'grantAmount')
    assertConcreteCurrency(grantCurrency)

    const note = patch.note ?? order.note
    const updated: Order = {
      ...order,
      account,
      ...(sku ? { sku } : {}),
      grantCurrency,
      grantScope,
      grantAmount,
      ...(note ? { note } : {}),
      status: 'paid'
    }
    await this.ctx.database.set(
      'chatluna_currency_topup_order',
      { id: order.id },
      {
        account,
        sku: updated.sku,
        grantCurrency,
        grantScope,
        grantAmount,
        note: updated.note,
        status: 'paid'
      }
    )

    return this.creditOrder(updated, true)
  }

  async retry(orderId: string): Promise<Order> {
    const [order] = await this.ctx.database.get('chatluna_currency_topup_order', { id: orderId })
    if (!order) throw new TopupError(404, `Order not found: ${orderId}`)
    if (order.status !== 'paid') {
      throw new TopupError(409, `Only paid orders can be retried (current status: ${order.status})`)
    }
    return this.creditOrder(order, true)
  }

  private mountRoutes(): void {
    const base = normalizePath(this.config.path)
    this.ctx.std.server.post(`${base}/:provider`, async (req: Request & { params?: Dict<string> }, res: Response) => {
      const providerName = req.params?.['provider'] ?? ''
      let body: Buffer
      try {
        const contentLength = Number(req.headers.get('content-length'))
        if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
          res.status = 413
          res.headers.set('content-type', 'application/json')
          res.body = JSON.stringify({ ok: false, error: 'Payload too large' })
          return
        }
        const ab = await req.arrayBuffer()
        if (ab.byteLength > MAX_BODY_BYTES) {
          res.status = 413
          res.headers.set('content-type', 'application/json')
          res.body = JSON.stringify({ ok: false, error: 'Payload too large' })
          return
        }
        body = Buffer.from(ab)
      } catch {
        res.status = 400
        res.headers.set('content-type', 'application/json')
        res.body = JSON.stringify({ ok: false, error: 'Failed to read request body' })
        return
      }

      const headers: Dict<string> = {}
      req.headers.forEach((value: string, key: string) => {
        headers[key.toLowerCase()] = value
      })

      const query: Dict<string> = {}
      try {
        const url = new URL(req.url, 'http://localhost')
        url.searchParams.forEach((value, key) => {
          query[key] = value
        })
      } catch {
        // ignore malformed URL query
      }

      const result = await this.handleWebhook(providerName, { headers, query, body })
      res.status = result.status
      if (typeof result.body === 'string') {
        res.headers.set('content-type', 'text/plain; charset=utf-8')
        res.body = result.body
      } else {
        res.headers.set('content-type', 'application/json; charset=utf-8')
        res.body = JSON.stringify(result.body)
      }
    })
  }
}
