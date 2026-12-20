import type { Context } from 'cordis'
import type {} from '@cordisjs/plugin-database'
import type {} from 'chatluna-plugin-currency'
import { Config } from './config'
import { applyCommands } from './commands'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

export * from './types'
export { Config } from './config'
export { formatDateInTimeZone, performCheckin, previousDate } from './checkin'

export const name = 'chatluna-currency-checkin'
export const inject = ['chatluna_currency', 'model', 'database']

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

  applyCommands(ctx, config)
}
