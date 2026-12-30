import { afterEach, describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { installNamespace } from 'chatluna/namespace'
import Database from '@cordisjs/database'
import SQLiteDriver from '@cordisjs/database-sqlite'
import Fs from '@cordisjs/fs'
import NodeFs from '@cordisjs/fs-node'
import Timer from '@cordisjs/timer'
import * as CurrencyPlugin from 'chatluna-plugin-currency'
import { Config, performCheckin } from '../src'

const contexts: Context[] = []

async function createTestCtx(currencyConfig: Partial<CurrencyPlugin.Config> = {}) {
  const ctx = installNamespace(new Context())
  await ctx.use(Fs)
  await ctx.use(NodeFs)
  await ctx.use(Timer)
  await ctx.use(Database)
  await ctx.use(SQLiteDriver, { path: ':memory:' })
  ctx.use(
    CurrencyPlugin,
    CurrencyPlugin.Config({
      defaultCurrency: 'gold',
      names: { gold: '金币' },
      sweepInterval: 0,
      retention: 0,
      ...currencyConfig
    })
  )
  await new Promise<void>((resolve) => {
    ctx.inject(['chatluna:currency', 'database', 'model'], (ready) => {
      ready.model.extend(
        'chatluna_currency_checkin',
        {
          account: 'string(128)',
          scope: 'string(128)',
          lastDate: 'string(16)',
          streak: 'unsigned(4)',
          total: 'unsigned(4)',
          updatedAt: 'timestamp'
        },
        { primary: ['account', 'scope'] }
      )
      resolve()
    })
  })
  contexts.push(ctx)
  return ctx
}

afterEach(async () => {
  while (contexts.length) {
    await contexts.pop()!.fiber.dispose()
  }
})

describe('chatluna-plugin-currency-checkin', () => {
  it('grants reward once per day and blocks duplicate check-in', async () => {
    const ctx = await createTestCtx()
    const cfg = Config({ minReward: 20, maxReward: 20, streakBonus: 5, maxStreakBonus: 10, timezone: 'Asia/Shanghai' })
    const day1 = new Date('2026-12-15T02:00:00Z')

    const first = await performCheckin(ctx, cfg, 'user:1', '', day1)
    expect(first.ok).toBe(true)
    expect(first.alreadyCheckedIn).toBe(false)
    expect(first.reward).toBe(20)
    expect(first.streak).toBe(1)
    expect(first.total).toBe(1)
    expect(first.balance).toBe(20)

    const second = await performCheckin(ctx, cfg, 'user:1', '', new Date('2026-12-15T10:00:00Z'))
    expect(second.ok).toBe(false)
    expect(second.alreadyCheckedIn).toBe(true)
    expect(second.balance).toBe(20)
  })

  it('applies capped streak bonus and resets when a day is missed', async () => {
    const ctx = await createTestCtx()
    const cfg = Config({ minReward: 10, maxReward: 10, streakBonus: 5, maxStreakBonus: 8, timezone: 'Asia/Shanghai' })

    const d1 = await performCheckin(ctx, cfg, 'user:2', '', new Date('2026-12-15T03:00:00Z'))
    expect(d1).toMatchObject({ ok: true, base: 10, bonus: 0, reward: 10, streak: 1, total: 1 })

    const d2 = await performCheckin(ctx, cfg, 'user:2', '', new Date('2026-12-16T03:00:00Z'))
    expect(d2).toMatchObject({ ok: true, base: 10, bonus: 5, reward: 15, streak: 2, total: 2 })

    const d3 = await performCheckin(ctx, cfg, 'user:2', '', new Date('2026-12-17T03:00:00Z'))
    expect(d3).toMatchObject({ ok: true, base: 10, bonus: 8, reward: 18, streak: 3, total: 3 })

    // Skip Dec 18 -> streak resets to 1 on Dec 19
    const d5 = await performCheckin(ctx, cfg, 'user:2', '', new Date('2026-12-19T03:00:00Z'))
    expect(d5).toMatchObject({ ok: true, base: 10, bonus: 0, reward: 10, streak: 1, total: 4 })
    expect(d5.balance).toBe(53)
  })

  it('isolates check-in per guild scope', async () => {
    const ctx = await createTestCtx({ scope: 'guild' })
    const cfg = Config({ minReward: 15, maxReward: 15, streakBonus: 0, timezone: 'Asia/Shanghai' })
    const day = new Date('2026-12-15T04:00:00Z')

    const g1 = await performCheckin(ctx, cfg, 'user:3', 'guild:onebot:100', day)
    const g2 = await performCheckin(ctx, cfg, 'user:3', 'guild:onebot:200', day)
    expect(g1.ok).toBe(true)
    expect(g2.ok).toBe(true)
    expect(await ctx.chatluna.currency.balance('user:3', { currency: 'gold', scope: 'guild:onebot:100' })).toBe(15)
    expect(await ctx.chatluna.currency.balance('user:3', { currency: 'gold', scope: 'guild:onebot:200' })).toBe(15)
  })
})
