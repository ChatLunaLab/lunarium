import type { Context } from 'cordis'
import { loggerOf } from '@chatluna/utils'
import type {} from 'chatluna-plugin-currency'
import type { Session } from 'koishi'
import type { Config } from './config'
import { performCheckin } from './checkin'

export function applyCommands(ctx: Context, config: Config): void {
  ctx.inject(['koishi'], (kCtx) => {
    const command = (kCtx as unknown as { command?: unknown }).command
    if (typeof command !== 'function') {
      loggerOf(kCtx).error('koishi context has no command API; chatluna.currency.checkin was not registered')
      return
    }

    kCtx
      .command('chatluna.currency.checkin')
      .alias('签到', 'checkin', 'signin')
      .action(async ({ session }: { session?: Session }) => {
        if (!session) return
        const userId = (session as unknown as { user?: { id?: string | number } }).user?.id
        if (userId === undefined || userId === null || userId === '') {
          return session.text('.no-user')
        }
        const account = `user:${String(userId)}`
        const scope = ctx.chatluna.currency.resolveSessionScope(session)
        const result = await performCheckin(ctx, config, account, scope)
        const currencyName = ctx.chatluna.currency.displayName(result.currency)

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
  })
}
