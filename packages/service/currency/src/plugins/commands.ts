import type { Context } from 'cordis'
import type { Session } from 'koishi'
import type { CurrencyService } from '../service'
import { ACCOUNT_RE } from '../ledger'

function parseTargetAccount(raw: string): string {
  const trimmed = raw.trim()
  if (ACCOUNT_RE.test(trimmed)) return trimmed
  const mention = /id="([^"]+)"/.exec(trimmed)
  if (mention?.[1]) return `user:${mention[1]}`
  return `user:${trimmed}`
}

function sessionAccount(session: Session | undefined): string | undefined {
  const uid = (session as unknown as { user?: { id?: string | number } } | undefined)?.user?.id
  if (uid === undefined || uid === null || uid === '') return undefined
  return `user:${String(uid)}`
}

export function applyCommands(ctx: Context, currency: CurrencyService): void {
  const koishi = ctx

  koishi
    .command('chatluna.currency [currency:string]', '查看余额')
    .alias('余额')
    .option('all', '-a 显示全部币种')
    .action(async ({ session, options }, targetCurrency) => {
      const account = sessionAccount(session)
      if (!account || !session) return session?.text('currency.no-user')
      const scope = currency.resolveSessionScope(session)

      if (options?.all) {
        const list = await currency.balances(account, scope)
        if (list.length === 0) return session.text('currency.balance-empty')
        return list.map((row) => `${currency.displayName(row.currency)}：${row.value}`).join('\n')
      }

      if (!targetCurrency) {
        const list = await currency.balances(account, scope)
        if (list.length > 1) {
          return list.map((row) => `${currency.displayName(row.currency)}：${row.value}`).join('\n')
        }
      }

      const cur = targetCurrency || currency.config.defaultCurrency
      const value = await currency.balance(account, { currency: cur, scope })
      return session.text('currency.balance', {
        currency: currency.displayName(cur),
        balance: value
      })
    })

  if (currency.config.transfer.enabled) {
    koishi
      .command('chatluna.currency.pay <user:string> <amount:posint> [currency:string]', '给别人转账')
      .alias('转账')
      .action(async ({ session }, target, amount, targetCurrency) => {
        const from = sessionAccount(session)
        if (!from || !session) return session?.text('currency.no-user')
        if (!target || !amount) return session.text('currency.invalid-args')

        const to = parseTargetAccount(target)
        if (from === to) return session.text('currency.pay-self')

        const cur = targetCurrency || currency.config.defaultCurrency
        const scope = currency.resolveSessionScope(session)
        try {
          const ok = await currency.transfer(from, to, amount, {
            currency: cur,
            scope,
            tax: currency.config.transfer.tax,
            source: 'command:chatluna.currency.pay'
          })
          if (!ok) {
            const current = await currency.balance(from, { currency: cur, scope })
            return session.text('currency.insufficient', {
              amount,
              balance: current,
              currency: currency.displayName(cur)
            })
          }
          return session.text('currency.pay-success', {
            target: to,
            amount,
            currency: currency.displayName(cur)
          })
        } catch (error) {
          return error instanceof Error ? error.message : String(error)
        }
      })
  }

  koishi
    .command('chatluna.currency.grant <user:string> <amount:posint> [currency:string]', '给用户加钱', {
      authority: 4
    })
    .alias('加币')
    .action(async ({ session }, target, amount, targetCurrency) => {
      if (!target || !amount) return session?.text('currency.invalid-args')
      const account = parseTargetAccount(target)
      const cur = targetCurrency || currency.config.defaultCurrency
      const scope = currency.resolveSessionScope(session)
      try {
        await currency.gain(account, amount, {
          currency: cur,
          scope,
          source: 'command:chatluna.currency.grant'
        })
        const next = await currency.balance(account, { currency: cur, scope })
        return session?.text('currency.grant-success', {
          target: account,
          amount,
          balance: next,
          currency: currency.displayName(cur)
        })
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })

  koishi
    .command('chatluna.currency.deduct <user:string> <amount:posint> [currency:string]', '扣除用户余额', {
      authority: 4
    })
    .alias('扣币')
    .action(async ({ session }, target, amount, targetCurrency) => {
      if (!target || !amount) return session?.text('currency.invalid-args')
      const account = parseTargetAccount(target)
      const cur = targetCurrency || currency.config.defaultCurrency
      const scope = currency.resolveSessionScope(session)
      try {
        const ok = await currency.cost(account, amount, {
          currency: cur,
          scope,
          source: 'command:chatluna.currency.deduct'
        })
        if (!ok) {
          const current = await currency.balance(account, { currency: cur, scope })
          return session?.text('currency.insufficient', {
            amount,
            balance: current,
            currency: currency.displayName(cur)
          })
        }
        const next = await currency.balance(account, { currency: cur, scope })
        return session?.text('currency.deduct-success', {
          target: account,
          amount,
          balance: next,
          currency: currency.displayName(cur)
        })
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })

  koishi
    .command('chatluna.currency.set <user:string> <value:natural> [currency:string]', '修改用户余额', {
      authority: 4
    })
    .alias('设余额')
    .action(async ({ session }, target, value, targetCurrency) => {
      if (!target || value === undefined) return session?.text('currency.invalid-args')
      const account = parseTargetAccount(target)
      const cur = targetCurrency || currency.config.defaultCurrency
      const scope = currency.resolveSessionScope(session)
      try {
        await currency.set(account, value, {
          currency: cur,
          scope,
          source: 'command:chatluna.currency.set'
        })
        return session?.text('currency.set-success', {
          target: account,
          balance: value,
          currency: currency.displayName(cur)
        })
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })
}
