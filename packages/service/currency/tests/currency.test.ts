import { afterEach, describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { installNamespace } from 'chatluna/namespace'
import Database from '@cordisjs/database'
import SQLiteDriver from '@cordisjs/database-sqlite'
import Fs from '@cordisjs/fs'
import NodeFs from '@cordisjs/fs-node'
import Timer from '@cordisjs/timer'
import * as CurrencyPlugin from '../src/index'
import type { Config } from '../src/config'

async function createTestCtx(overrides: Partial<Config> = {}) {
  const ctx = installNamespace(new Context())
  await ctx.use(Fs)
  await ctx.use(NodeFs)
  await ctx.use(Timer)
  await ctx.use(Database)
  await ctx.use(SQLiteDriver, { path: ':memory:' })
  const config: Config = CurrencyPlugin.Config({
    defaultCurrency: 'gold',
    names: { gold: '金币', free: '赠币', paid: '充值币' },
    sweepInterval: 0,
    retention: 0,
    ...overrides
  })
  ctx.use(CurrencyPlugin, config)
  await new Promise<void>((resolve) => {
    ctx.inject(['chatluna:currency'], () => resolve())
  })
  return ctx
}

async function sumLedger(ctx: Context, account: string, currency: string, scope = ''): Promise<number> {
  const rows = await ctx.database.get('chatluna_currency_entry', { account, currency, scope })
  return rows.filter((r) => r.status === 'settled' || r.status === 'held').reduce((acc, r) => acc + r.amount, 0)
}

describe('chatluna-plugin-currency', () => {
  const contexts: Context[] = []
  afterEach(async () => {
    while (contexts.length) {
      await contexts.pop()!.fiber.dispose()
    }
  })

  it('maintains balance invariant across gain, cost, and concurrent holds', async () => {
    const ctx = await createTestCtx()
    contexts.push(ctx)
    const cur = ctx.chatluna.currency

    expect(await cur.gain('onebot:u1', 100, { currency: 'gold', source: 'test:init' })).toBe(true)
    expect(await cur.balance('onebot:u1', { currency: 'gold' })).toBe(100)

    // 5 concurrent debits of 30 on a 100 balance: at most 3 can succeed
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => cur.hold('onebot:u1', 30, { currency: 'gold', source: `test:race:${i}` }))
    )
    const succeeded = results.filter((r) => r !== undefined)
    expect(succeeded.length).toBe(3)

    const bal = await cur.balance('onebot:u1', { currency: 'gold' })
    expect(bal).toBe(10)
    expect(await sumLedger(ctx, 'onebot:u1', 'gold')).toBe(bal)

    // Settle one for less (15 -> refunds 15), refund one completely (30), settle one at full (30)
    expect(await succeeded[0]!.settle(15)).toBe(true)
    expect(await succeeded[1]!.refund('cancelled')).toBe(true)
    expect(await succeeded[2]!.settle()).toBe(true)
    // Idempotent refund after settle is a no-op
    expect(await succeeded[0]!.refund()).toBe(false)

    const finalBal = await cur.balance('onebot:u1', { currency: 'gold' })
    expect(finalBal).toBe(55) // 100 - 15 - 0 - 30
    expect(await sumLedger(ctx, 'onebot:u1', 'gold')).toBe(finalBal)
  })

  it('supports guild scope isolation and idempotent reverse', async () => {
    const ctx = await createTestCtx({ scope: 'guild' })
    contexts.push(ctx)
    const cur = ctx.chatluna.currency

    expect(cur.resolveSessionScope({ platform: 'onebot', guildId: '10001', isDirect: false })).toBe(
      'guild:onebot:10001'
    )
    expect(cur.resolveSessionScope({ platform: 'onebot', guildId: '10001', isDirect: true })).toBe('')

    await cur.gain('onebot:u2', 100, { currency: 'gold', source: 'test:topup' })
    expect(await cur.cost('onebot:u2', 65, { currency: 'gold', source: 'test:draw' })).toBe(true)
    const { rows: entries } = await cur.entries({ account: 'onebot:u2', source: 'test:draw' })
    expect(entries.length).toBe(1)
    const entry = entries[0]!
    expect(await cur.balance('onebot:u2', { currency: 'gold' })).toBe(35)

    // Reverse restores the deducted amount
    expect(await cur.reverse(entry.id, 'operator refund')).toBe(true)
    expect(await cur.balance('onebot:u2', { currency: 'gold' })).toBe(100)

    // Second reverse is idempotent no-op (returns false)
    expect(await cur.reverse(entry.id, 'operator refund')).toBe(false)
    expect(await cur.balance('onebot:u2', { currency: 'gold' })).toBe(100)
  })

  it('handles taxed transfer, atomic exchange, and idempotency keys', async () => {
    const ctx = await createTestCtx()
    contexts.push(ctx)
    const cur = ctx.chatluna.currency

    expect(await cur.gain('onebot:a', 200, { currency: 'gold', source: 'test:init', key: 'init:a' })).toBe(true)
    expect(await cur.gain('onebot:a', 200, { currency: 'gold', source: 'test:init', key: 'init:a' })).toBe(false)
    expect(await cur.balance('onebot:a', { currency: 'gold' })).toBe(200)

    // Transfer 100 with 5% tax -> sender -100, receiver +95, taxAccount +5
    expect(await cur.transfer('onebot:a', 'onebot:b', 100, { currency: 'gold', tax: 0.05 })).toBe(true)
    expect(await cur.balance('onebot:a', { currency: 'gold' })).toBe(100)
    expect(await cur.balance('onebot:b', { currency: 'gold' })).toBe(95)
    expect(await cur.balance(cur.config.taxAccount, { currency: 'gold' })).toBe(5)

    // Atomic exchange: 50 gold -> 500 paid
    expect(
      await cur.exchange(
        [
          { account: 'onebot:a', currency: 'gold', delta: -50 },
          { account: 'onebot:a', currency: 'paid', delta: 500 }
        ],
        { source: 'test:swap' }
      )
    ).toBe(true)
    expect(await cur.balance('onebot:a', { currency: 'gold' })).toBe(50)
    expect(await cur.balance('onebot:a', { currency: 'paid' })).toBe(500)

    // Insufficient exchange leaves balances untouched
    expect(
      await cur.exchange([
        { account: 'onebot:a', currency: 'gold', delta: -999 },
        { account: 'onebot:a', currency: 'paid', delta: 9999 }
      ])
    ).toBe(false)
    expect(await cur.balance('onebot:a', { currency: 'paid' })).toBe(500)
  })

  it('recovers stale holds from prior boot and emits currency/change', async () => {
    const ctx = await createTestCtx()
    contexts.push(ctx)
    const cur = ctx.chatluna.currency

    const events: string[] = []
    ctx.on('currency/change', (e) => events.push(e.kind))

    await cur.gain('onebot:u3', 100, { currency: 'gold', source: 'test:init' })
    const charge = await cur.hold('onebot:u3', 40, { currency: 'gold', source: 'test:stale' })
    expect(charge).toBeDefined()
    expect(await cur.balance('onebot:u3', { currency: 'gold' })).toBe(60)

    // Simulate a previous process boot by changing entry.boot
    await ctx.database.set('chatluna_currency_entry', { id: charge!.id }, { boot: 'old-boot-id' })
    const recovered = await cur.recovery.recoverStaleHolds()
    expect(recovered).toBe(1)
    expect(await cur.balance('onebot:u3', { currency: 'gold' })).toBe(100)
    expect(events).toContain('gain')
    expect(events).toContain('hold')
    expect(events).toContain('recover')
  })
})
