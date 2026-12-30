import type { Context } from 'cordis'
import type { Schema } from '@chatluna/schema'
import { ClawBot, type ClawBotConfig } from './bot'

export * from './bot'
export * from './decode'
export * from './internal'
export * from './message'
export * from './polling'
export * from './read'
export * from './types'
export * from './state'

export type Config = ClawBotConfig

export const name = 'chatluna-plugin-adapter-clawbot'
export const inject = ['satori', 'std:http']
export const Config: Schema<Config> = ClawBot.Config

/** Mount ClawBot as a constructor plugin, so bot registration belongs to the entry's own fiber. */
export function apply(ctx: Context, config: Config) {
  ctx.use(ClawBot, config)
}
