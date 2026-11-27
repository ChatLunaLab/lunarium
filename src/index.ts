import type { Context } from 'cordis'
import type { Schema } from '@chatluna/schema'
import { WeChatBot, type WeChatConfig } from './bot'

export * from './bot'
export * from './decode'
export * from './internal'
export * from './message'
export * from './polling'
export * from './read'
export * from './types'
export * from './state'

export type Config = WeChatConfig

export const name = 'chatluna-platform-wechat'
export const inject = ['satori', 'http']
export const Config: Schema<Config> = WeChatBot.Config

/** Mount WeChatBot as a constructor plugin, so bot registration belongs to the entry's own fiber. */
export function apply(ctx: Context, config: Config) {
  ctx.plugin(WeChatBot, config)
}
