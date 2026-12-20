import { randomInt } from 'node:crypto'
import type { Context } from 'cordis'
import type {} from '@cordisjs/plugin-database'
import type {} from 'chatluna-plugin-currency'
import type { Config } from './config'
import type { CheckinRecord, CheckinResult } from './types'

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
