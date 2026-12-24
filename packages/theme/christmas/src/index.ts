import type { Context } from 'cordis'
import { Schema } from '@chatluna/schema'
import type {} from '@chatluna/ui-server'
import { CHRISTMAS_THEMES } from './themes'

export const name = 'chatluna-theme-christmas'

export interface Config {}
export const Config: Schema<Config> = Schema.object({})

export const inject = ['chatluna_webui']

export function apply(ctx: Context): void {
  ctx.chatluna_webui.addEntry(
    {
      baseUrl: import.meta.url,
      source: '../client/index.ts',
      bundle: '../dist/client.js',
      themes: CHRISTMAS_THEMES
    },
    'theme-christmas'
  )
}

export * from './themes'
