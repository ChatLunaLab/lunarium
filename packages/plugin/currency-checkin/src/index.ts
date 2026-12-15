import { randomInt } from 'node:crypto'
import type { Context } from 'cordis'
import type {} from '@cordisjs/plugin-database'
import type {} from 'chatluna-plugin-currency'
import type {} from 'koishi'
import { Config } from './config'
import type { CheckinRecord, CheckinResult } from './types'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export * from './types'
export { Config } from './config'

export const name = 'chatluna-currency-checkin'
export const inject = ['chatluna_currency', 'model', 'database', 'koishi']

const DAY_MS = 24 * 60 * 60_000

export function formatDateInTimeZone(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date)
    const year = parts.find((p) => p.type === 'year')?.value
    const month = parts.find((p) => p.type === 'month')?.value
    const day = parts.find((p) => p.type === 'day')?.value
    if (year && month && day) return `${year}-${month}-${day}`
  } catch {
    // Fallback to UTC if timezone identifier is invalid.
  }
  return date.toISOString().slice(0, 10)
}

export function previousDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const utc = Date.UTC(y, m - 1, d) - DAY_MS
  return new Date(utc).toISOString().slice(0, 10)
}

function rollReward(minReward: number, maxReward: number): number {
  const low = Math.max(1, Math.min(minReward, maxReward))
  const high = Math.max(low, Math.max(minReward, maxReward))
  return low === high ? low : randomInt(low, high + 1)
}

export async function performCheckin(
  ctx: Context,
  config: Config,
  account: string,
  scope = '',
  now: Date = new Date()
): Promise<CheckinResult> {
  const cur = ctx.chatluna_currency
  const targetCurrency = config.currency?.trim() || cur.config.defaultCurrency
  const today = formatDateInTimeZone(now, config.timezone || 'Asia/Shanghai')
  const yesterday = previousDate(today)

  const [existing] = await ctx.database.get('chatluna_currency_checkin', { account, scope })
  if (existing && existing.lastDate === today) {
    const balance = await cur.balance(account, { currency: targetCurrency, scope })
    return {
      ok: false,
      alreadyCheckedIn: true,
      date: today,
      base: 0,
      bonus: 0,
      reward: 0,
      streak: existing.streak,
      total: existing.total,
      balance,
      currency: targetCurrency
    }
  }

  const streak = existing && existing.lastDate === yesterday ? existing.streak + 1 : 1
  const total = (existing?.total ?? 0) + 1
  const base = rollReward(config.minReward, config.maxReward)
  const bonus =
    streak > 1 && config.streakBonus > 0
      ? Math.min((streak - 1) * config.streakBonus, config.maxStreakBonus)
      : 0
  const reward = base + bonus

  const granted = await cur.gain(account, reward, {
    currency: targetCurrency,
    scope,
    source: 'checkin',
    reason: streak > 1 ? `第 ${streak} 天连续签到` : '每日签到',
    key: `checkin:${scope}:${account}:${today}`
  })

  if (!granted) {
    const balance = await cur.balance(account, { currency: targetCurrency, scope })
    return {
      ok: false,
      alreadyCheckedIn: true,
      date: today,
      base: 0,
      bonus: 0,
      reward: 0,
      streak: existing?.streak ?? streak,
      total: existing?.total ?? total,
      balance,
      currency: targetCurrency
    }
  }

  const record: CheckinRecord = {
    account,
    scope,
    lastDate: today,
    streak,
    total,
    updatedAt: now
  }

  if (existing) {
    await ctx.database.set(
      'chatluna_currency_checkin',
      { account, scope },
      { lastDate: today, streak, total, updatedAt: now }
    )
  } else {
    await ctx.database.create('chatluna_currency_checkin', record)
  }

  const balance = await cur.balance(account, { currency: targetCurrency, scope })
  return {
    ok: true,
    alreadyCheckedIn: false,
    date: today,
    base,
    bonus,
    reward,
    streak,
    total,
    balance,
    currency: targetCurrency
  }
}

export function apply(ctx: Context, config: Config): void {
  ctx.model.extend(
    'chatluna_currency_checkin',
    {
      account: 'string(128)',
      scope: 'string(128)',
      lastDate: 'string(16)',
      streak: 'unsigned(4)',
      total: 'unsigned(4)',
      updatedAt: 'timestamp'
    },
    {
      primary: ['account', 'scope']
    }
  )

  const i18n = (ctx as unknown as { i18n?: { define(locale: string, dict: unknown): void } }).i18n
  i18n?.define('zh', zh)
  i18n?.define('zh-CN', zh)
  i18n?.define('en', en)
  i18n?.define('en-US', en)

  const koishi = (ctx as unknown as { koishi?: { command(name: string): any } }).koishi
  if (!koishi?.command) return

  koishi
    .command('chatluna.currency.checkin')
    .alias('签到', 'checkin', 'signin')
    .action(async ({ session }: { session?: any }) => {
      if (!session) return
      const userId = session.user?.id
      if (userId === undefined || userId === null || userId === '') {
        return session.text('.no-user')
      }
      const account = `user:${String(userId)}`
      const scope = ctx.chatluna_currency.resolveSessionScope(session)
      const result = await performCheckin(ctx, config, account, scope)
      const currencyName = ctx.chatluna_currency.displayName(result.currency)

      if (result.alreadyCheckedIn) {
        return session.text('.already', {
          streak: result.streak,
          total: result.total,
          balance: result.balance,
          currency: currencyName
        })
      }

      if (result.bonus > 0) {
        return session.text('.success-bonus', {
          reward: result.reward,
          base: result.base,
          bonus: result.bonus,
          streak: result.streak,
          total: result.total,
          balance: result.balance,
          currency: currencyName
        })
      }

      return session.text('.success', {
        reward: result.reward,
        streak: result.streak,
        total: result.total,
        balance: result.balance,
        currency: currencyName
      })
    })
}
