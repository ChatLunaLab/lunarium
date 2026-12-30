import type { Context } from 'cordis'
import type {} from 'koishi'
import { Config } from './config'
import { CurrencyTopupService } from './service'
import { applyCommands } from './plugins/commands'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export * from './types'
export { Config, ProductSchema } from './config'
export { CurrencyTopupService } from './service'

export const name = 'chatluna-currency-topup'
export const inject = ['chatluna:currency', 'model', 'database', 'std:server']

export function apply(ctx: Context, config: Config): void {
  ctx.use(CurrencyTopupService, config)
  ctx.inject(['chatluna:currency_topup', 'koishi'], (kCtx) => {
    const i18n = (kCtx as unknown as { i18n?: { define(locale: string, dict: unknown): void } }).i18n
    i18n?.define('zh', zh)
    i18n?.define('zh-CN', zh)
    i18n?.define('en', en)
    i18n?.define('en-US', en)
    applyCommands(kCtx, kCtx.chatluna.currency_topup)
  })
}
