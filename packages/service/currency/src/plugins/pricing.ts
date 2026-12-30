import type { Context } from 'cordis'
import { type Argv, Command, Schema, type Session } from 'koishi'
import { loggerOf } from '@chatluna/utils'
import type { CurrencyService } from '../service'
import type { Price } from '../types'

export const AFTER_EXECUTE_SYMBOL = Symbol.for('chatluna.koishi.after-execute')

export function hasAfterExecutePatch(): boolean {
  return Boolean((Command as unknown as Record<symbol, unknown>)[AFTER_EXECUTE_SYMBOL])
}

function label<S, T>(schema: Schema<S, T>, text: string): Schema<S, T> {
  return schema.extra('label' as never, text as never)
}

function resolveCommandPrice(command: Command): Price | undefined {
  return command.config.price
}

function resolvePriceCurrency(currency: CurrencyService, raw?: string): string {
  const trimmed = raw?.trim()
  return trimmed ? trimmed : currency.config.defaultCurrency
}

function hasFreeOption(argv: Argv): boolean {
  const command = argv.command
  if (!command || !argv.options) return false
  for (const [name, value] of Object.entries(argv.options)) {
    if (value === undefined || value === false) continue
    const def = command._options[name]
    if (def?.free) return true
  }
  return false
}

interface SchemaRegistryLike {
  define(name: string, source: () => Schema): () => void
  invalidate(...names: string[]): void
}

function buildCurrencyChoiceSchema(currency: CurrencyService): Schema {
  const defaultCode = currency.config.defaultCurrency
  const defaultLabel = currency.displayName(defaultCode)
  const codes = [...new Set([defaultCode, ...Object.keys(currency.config.names)])].filter(Boolean)
  return Schema.union([
    Schema.const('').description(`默认货币（${defaultLabel}）`),
    ...codes.map((code) => {
      const name = currency.displayName(code)
      return Schema.const(code).description(name !== code ? `${name} (${code})` : code)
    })
  ]).default('')
}

export function applyPricing(ctx: Context, currency: CurrencyService): void {
  ctx.inject(['chatluna:schemas' as never], (sCtx) => {
    const schemas = (sCtx as unknown as { chatluna?: { schemas?: SchemaRegistryLike } }).chatluna?.schemas
    if (!schemas) return
    schemas.define('currency', () => buildCurrencyChoiceSchema(currency))
    ;(sCtx as unknown as { on(event: string, listener: () => void): void }).on('chatluna/config-change', () => {
      schemas.invalidate('currency')
    })
  })

  ctx.schema?.extend(
    'command',
    Schema.object({
      price: label(
        Schema.object({
          amount: label(Schema.natural().default(0), '每次消耗').description('调用一次扣除多少，0 表示免费。'),
          currency: label(Schema.string().role('dynamic', { name: 'currency' }), '扣款币种').description(
            '留空则使用默认货币。'
          )
        }),
        '指令收费'
      )
    })
  )

  ctx.schema?.extend(
    'command-option',
    Schema.object({
      free: label(Schema.boolean().default(false), '免扣费').description('携带此选项调用时免除指令费用。')
    })
  )

  if (!hasAfterExecutePatch()) {
    loggerOf(ctx).error(
      'Koishi runtime does not provide command/after-execute (missing %s); command pricing is disabled.',
      String(AFTER_EXECUTE_SYMBOL)
    )
    return
  }

  ctx.on('command/before-execute', async (argv: Argv) => {
    const command = argv.command
    const session = argv.session
    if (!command || !session) return

    const userId = (session as unknown as { user?: { id?: string | number } }).user?.id
    if (userId === undefined || userId === null || userId === '') return
    if (hasFreeOption(argv)) return

    const price = resolveCommandPrice(command)
    if (!price) return

    const resolvedAmount = typeof price.amount === 'function' ? session.resolve(price.amount) : price.amount
    if (typeof resolvedAmount !== 'number' || !Number.isSafeInteger(resolvedAmount) || resolvedAmount <= 0) {
      return
    }

    const account = `user:${String(userId)}`
    const scope = currency.resolveSessionScope(session)
    const targetCurrency = resolvePriceCurrency(currency, price.currency)

    const charge = await currency.hold(account, resolvedAmount, {
      currency: targetCurrency,
      scope,
      source: `command:${command.name}`,
      session
    })

    if (!charge) {
      const current = await currency.balance(account, { currency: targetCurrency, scope })
      return session.text('currency.insufficient', {
        amount: resolvedAmount,
        balance: current,
        currency: currency.displayName(targetCurrency)
      })
    }

    argv.charge = charge
  })

  ctx.on('command/after-execute', async (argv: Argv, outcome: 'ok' | 'aborted' | 'error') => {
    const charge = argv.charge
    if (!charge || charge.closed) return
    try {
      if (outcome === 'ok') {
        if (!currency.isDetached(charge.id)) {
          await charge.settle()
        }
      } else {
        await charge.refund(`command ${outcome}`)
      }
    } catch (error) {
      loggerOf(ctx).warn('failed to finalize charge %s (%s): %o', charge.id, outcome, error)
    }
  })

  ;(ctx as unknown as { on(event: string, listener: (...args: unknown[]) => void): void }).on(
    'help/command',
    (output: unknown, command: unknown, session: unknown) => {
      if (!Array.isArray(output) || !(command instanceof Command) || !session) return
      const s = session as Session
      const price = resolveCommandPrice(command)
      if (!price) return
      const amount = typeof price.amount === 'function' ? s.resolve(price.amount) : price.amount
      if (typeof amount !== 'number' || amount <= 0) return
      const targetCurrency = resolvePriceCurrency(currency, price.currency)
      const labelText = currency.displayName(targetCurrency)
      output.push(s.text('currency.help-price', { amount, currency: labelText }))
    }
  )
}
