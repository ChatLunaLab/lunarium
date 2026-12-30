import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from 'cordis'
import { installNamespace } from 'chatluna/namespace'
import Database from '@cordisjs/database'
import SQLiteDriver from '@cordisjs/database-sqlite'
import Fs from '@cordisjs/fs'
import NodeFs from '@cordisjs/fs-node'
import Timer from '@cordisjs/timer'
import * as CurrencyPlugin from '../../../service/currency/src/index'
import * as TopupPlugin from '../../../service/currency-topup/src/index'
import * as WebhookPlugin from '../src/index'

class MockServer extends Service {
  constructor(ctx: Context) {
    super(ctx, 'std:server')
  }
  post() {}
}

async function createTestCtx(webhookConfig: Partial<WebhookPlugin.Config> = {}) {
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
        pack50: {
          title: '50 金币',
          grant: { currency: 'gold', amount: 50 },
          price: 500,
          fiat: 'CNY'
        }
      }
    })
  )
  ctx.use(
    WebhookPlugin,
    WebhookPlugin.Config({
      name: 'webhook',
      secret: 'super-secret-key',
      tolerance: 300_000,
      trustGrant: false,
      checkoutUrl: 'https://pay.example/order/{order}?sku={sku}&account={account}',
      ...webhookConfig
    })
  )
  await new Promise<void>((resolve) => {
    ctx.inject(['chatluna:currency_topup'], () => setTimeout(resolve, 10))
  })
  return ctx
}

describe('chatluna-plugin-currency-topup-webhook', () => {
  const contexts: Context[] = []
  afterEach(async () => {
    while (contexts.length) {
      await contexts.pop()!.fiber.dispose()
    }
  })

  it('verifies HMAC-SHA256 signature, rejects tampered/expired requests, and credits valid payloads', async () => {
    const ctx = await createTestCtx()
    contexts.push(ctx)

    const bodyObj = { id: 'wh-1', account: 'onebot:u1', sku: 'pack50', paid: 500, fiat: 'CNY' }
    const raw = JSON.stringify(bodyObj)
    const ts = String(Math.floor(Date.now() / 1000))
    const sig = WebhookPlugin.signWebhook('super-secret-key', ts, raw)

    // Wrong signature -> 401
    const badSig = await ctx.chatluna.currency_topup.handleWebhook('webhook', {
      headers: { 'x-chatluna-timestamp': ts, 'x-chatluna-signature': 'sha256=deadbeef' },
      query: {},
      body: Buffer.from(raw)
    })
    expect(badSig.status).toBe(401)

    // Expired timestamp -> 401
    const oldTs = String(Math.floor(Date.now() / 1000) - 600)
    const oldSig = WebhookPlugin.signWebhook('super-secret-key', oldTs, raw)
    const expired = await ctx.chatluna.currency_topup.handleWebhook('webhook', {
      headers: { 'x-chatluna-timestamp': oldTs, 'x-chatluna-signature': oldSig },
      query: {},
      body: Buffer.from(raw)
    })
    expect(expired.status).toBe(401)

    // Valid request -> 200 & balance credited
    const ok = await ctx.chatluna.currency_topup.handleWebhook('webhook', {
      headers: { 'x-chatluna-timestamp': ts, 'x-chatluna-signature': sig },
      query: {},
      body: Buffer.from(raw)
    })
    expect(ok.status).toBe(200)
    expect(await ctx.chatluna.currency.balance('onebot:u1', { currency: 'gold' })).toBe(50)

    // Replay -> 200 duplicate, no double credit
    const replay = await ctx.chatluna.currency_topup.handleWebhook('webhook', {
      headers: { 'x-chatluna-timestamp': ts, 'x-chatluna-signature': sig },
      query: {},
      body: Buffer.from(raw)
    })
    expect(replay.status).toBe(200)
    expect(await ctx.chatluna.currency.balance('onebot:u1', { currency: 'gold' })).toBe(50)
  })

  it('enforces trustGrant gating and renders checkoutUrl template', async () => {
    const ctxDenied = await createTestCtx({ trustGrant: false })
    contexts.push(ctxDenied)

    const { checkout, order } = await ctxDenied.chatluna.currency_topup.create('onebot:u2', 'pack50', 'webhook')
    expect(checkout?.url).toBe(
      `https://pay.example/order/${encodeURIComponent(order.id)}?sku=pack50&account=${encodeURIComponent('onebot:u2')}`
    )

    const grantBody = JSON.stringify({
      id: 'wh-grant-1',
      account: 'onebot:u2',
      grant: { currency: 'gold', amount: 123 },
      paid: 1230,
      fiat: 'CNY'
    })
    const ts = String(Math.floor(Date.now() / 1000))
    const sig = WebhookPlugin.signWebhook('super-secret-key', ts, grantBody)

    const denied = await ctxDenied.chatluna.currency_topup.handleWebhook('webhook', {
      headers: { 'x-chatluna-timestamp': ts, 'x-chatluna-signature': sig },
      query: {},
      body: Buffer.from(grantBody)
    })
    expect(denied.status).toBe(400)

    const ctxAllowed = await createTestCtx({ trustGrant: true })
    contexts.push(ctxAllowed)
    const allowed = await ctxAllowed.chatluna.currency_topup.handleWebhook('webhook', {
      headers: { 'x-chatluna-timestamp': ts, 'x-chatluna-signature': sig },
      query: {},
      body: Buffer.from(grantBody)
    })
    expect(allowed.status).toBe(200)
    expect(await ctxAllowed.chatluna.currency.balance('onebot:u2', { currency: 'gold' })).toBe(123)
  })
})
