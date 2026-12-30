import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from 'cordis'
import { installNamespace } from 'chatluna/namespace'
import Database from '@cordisjs/database'
import SQLiteDriver from '@cordisjs/database-sqlite'
import Fs from '@cordisjs/fs'
import NodeFs from '@cordisjs/fs-node'
import Timer from '@cordisjs/timer'
import * as CurrencyPlugin from '../../currency/src/index'
import * as TopupPlugin from '../src/index'
import type { Order, TopupProvider } from '../src/types'

class MockServer extends Service {
  routes: { method: string; path: string; handler: Function }[] = []
  constructor(ctx: Context) {
    super(ctx, 'std:server')
  }
  post(path: string, handler: Function) {
    this.routes.push({ method: 'POST', path, handler })
  }
}

async function createTestCtx() {
  const ctx = installNamespace(new Context())
  await ctx.use(Fs)
  await ctx.use(NodeFs)
  await ctx.use(Timer)
  await ctx.use(Database)
  await ctx.use(SQLiteDriver, { path: ':memory:' })
  await ctx.use(MockServer)
  ctx.use(
    CurrencyPlugin,
    CurrencyPlugin.Config({
      defaultCurrency: 'gold',
      sweepInterval: 0,
      retention: 0
    })
  )
  ctx.use(
    TopupPlugin,
    TopupPlugin.Config({
      path: '/currency/topup',
      reconcileInterval: 0,
      products: {
        pack100: {
          title: '100 金币包',
          grant: { currency: 'gold', amount: 100 },
          price: 1000,
          fiat: 'CNY'
        }
      }
    })
  )
  await new Promise<void>((resolve) => {
    ctx.inject(['chatluna:currency_topup'], () => resolve())
  })
  return ctx
}

describe('chatluna-plugin-currency-topup', () => {
  const contexts: Context[] = []
  afterEach(async () => {
    while (contexts.length) {
      await contexts.pop()!.fiber.dispose()
    }
  })

  it('creates pending order, processes webhook, deduplicates replays, and emits currency/topup once', async () => {
    const ctx = await createTestCtx()
    contexts.push(ctx)

    const topupEvents: Order[] = []
    ctx.on('currency/topup', (order) => topupEvents.push(order))

    const provider: TopupProvider = {
      name: 'mockpay',
      async checkout(order) {
        return { url: `https://pay.test/checkout/${order.id}` }
      },
      async receive(req) {
        const data = JSON.parse(req.body.toString('utf8'))
        return {
          externalId: data.ext,
          order: data.order,
          paid: data.paid,
          fiat: data.fiat,
          payload: data
        }
      }
    }
    const dispose = ctx.chatluna.currency_topup.provider(provider)

    const { order, checkout } = await ctx.chatluna.currency_topup.create('onebot:u1', 'pack100', 'mockpay')
    expect(order.status).toBe('pending')
    expect(checkout?.url).toBe(`https://pay.test/checkout/${order.id}`)

    const payload = Buffer.from(JSON.stringify({ ext: 'ext-1', order: order.id, paid: 1000, fiat: 'CNY' }))
    const res1 = await ctx.chatluna.currency_topup.handleWebhook('mockpay', {
      headers: {},
      query: {},
      body: payload
    })
    expect(res1.status).toBe(200)
    expect(await ctx.chatluna.currency.balance('onebot:u1', { currency: 'gold' })).toBe(100)
    expect(topupEvents.length).toBe(1)

    // Replay with same externalId is idempotent
    const res2 = await ctx.chatluna.currency_topup.handleWebhook('mockpay', {
      headers: {},
      query: {},
      body: payload
    })
    expect(res2.status).toBe(200)
    expect(await ctx.chatluna.currency.balance('onebot:u1', { currency: 'gold' })).toBe(100)
    expect(topupEvents.length).toBe(1)

    // Disposing provider makes webhook return 404
    dispose()
    const res3 = await ctx.chatluna.currency_topup.handleWebhook('mockpay', {
      headers: {},
      query: {},
      body: payload
    })
    expect(res3.status).toBe(404)
  })

  it('persists rejected orders and lets operator resolve them', async () => {
    const ctx = await createTestCtx()
    contexts.push(ctx)

    const rejectedEvents: Order[] = []
    ctx.on('currency/topup-rejected', (order) => rejectedEvents.push(order))

    ctx.chatluna.currency_topup.provider({
      name: 'mockpay',
      async receive(req) {
        const data = JSON.parse(req.body.toString('utf8'))
        return {
          externalId: data.ext,
          account: data.account,
          sku: data.sku,
          paid: data.paid,
          fiat: 'CNY',
          payload: data
        }
      }
    })

    // Unknown SKU -> rejected
    const res = await ctx.chatluna.currency_topup.handleWebhook('mockpay', {
      headers: {},
      query: {},
      body: Buffer.from(JSON.stringify({ ext: 'ext-bad', account: 'onebot:u2', sku: 'unknown_sku', paid: 1000 }))
    })
    expect(res.status).toBe(200)
    expect(rejectedEvents.length).toBe(1)
    expect(rejectedEvents[0]!.status).toBe('rejected')

    // Operator resolves rejected order
    const resolved = await ctx.chatluna.currency_topup.resolve(rejectedEvents[0]!.id, {
      sku: 'pack100',
      note: 'mapped to pack100'
    })
    expect(resolved.status).toBe('credited')
    expect(await ctx.chatluna.currency.balance('onebot:u2', { currency: 'gold' })).toBe(100)
  })

  it('recovers paid-but-uncredited orders via reconcile without double crediting', async () => {
    const ctx = await createTestCtx()
    contexts.push(ctx)

    const topupEvents: Order[] = []
    ctx.on('currency/topup', (order) => topupEvents.push(order))

    // Insert an order stuck in 'paid' state (simulating crash between paid write and gain)
    await ctx.database.create('chatluna_currency_topup_order', {
      id: 'ord-crash-1',
      provider: 'mockpay',
      externalId: 'ext-crash-1',
      account: 'onebot:u3',
      grantScope: '',
      sku: 'pack100',
      grantCurrency: 'gold',
      grantAmount: 100,
      paid: 1000,
      fiat: 'CNY',
      status: 'paid',
      createdAt: new Date(),
      paidAt: new Date()
    })

    const r1 = await ctx.chatluna.currency_topup.reconcile()
    expect(r1.credited).toBe(1)
    expect(await ctx.chatluna.currency.balance('onebot:u3', { currency: 'gold' })).toBe(100)
    expect(topupEvents.length).toBe(0)

    // Second reconcile does nothing
    const r2 = await ctx.chatluna.currency_topup.reconcile()
    expect(r2.credited).toBe(0)
    expect(await ctx.chatluna.currency.balance('onebot:u3', { currency: 'gold' })).toBe(100)
    expect(topupEvents.length).toBe(0)
  })
})
