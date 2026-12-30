import type { Context } from 'cordis'
import type {} from 'koishi'
import { Config } from './config'
import { CurrencyService } from './service'
import { applyPricing } from './plugins/pricing'
import { applyCommands } from './plugins/commands'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export * from './types'
export { Config, type ScopeMode, type TransferConfig } from './config'
export { CurrencyService } from './service'
export {
  ACCOUNT_RE,
  assertAccount,
  assertConcreteCurrency,
  assertNonNegativeInt,
  assertPositiveInt,
  uuidv7
} from './ledger'
export { AFTER_EXECUTE_SYMBOL, hasAfterExecutePatch } from './plugins/pricing'

export const name = 'chatluna-currency'
export const inject = ['model', 'database', 'std:timer']

export function apply(ctx: Context, config: Config): void {
  ctx.use(CurrencyService, config)
  ctx.inject(['chatluna:currency', 'koishi'], (kCtx) => {
    const i18n = (kCtx as unknown as { i18n?: { define(locale: string, dict: unknown): void } }).i18n
    i18n?.define('zh', zh)
    i18n?.define('zh-CN', zh)
    i18n?.define('en', en)
    i18n?.define('en-US', en)
    applyPricing(kCtx, kCtx.chatluna.currency)
    applyCommands(kCtx, kCtx.chatluna.currency)
  })
}
