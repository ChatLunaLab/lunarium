import type { Context } from 'cordis'
import type {} from '@cordisjs/timer'
import { loggerOf } from '@chatluna/utils'
import { Config } from './config'
import Puppeteer from './service'
import Canvas from './canvas'
import { html } from './plugins/html'
import { restart } from './plugins/restart'
import { tools } from './tools'

export { Config } from './config'
export { default as Puppeteer, type PageOptions, type RenderCallback } from './service'
export { default as CanvasService } from './canvas'
export * from './svg'
export { injectDefaultFont } from './font'

export const name = 'chatluna-puppeteer'

export function apply(ctx: Context, config: Config) {
  if (!config.enablePuppeteer) return
  ctx.use(Puppeteer, config)
  ctx.inject(['puppeteer', 'tools', 'chatluna:computer'], tools)
  if (config.enableCanvas) ctx.use(Canvas)
  if (config.registerHtmlComponent) ctx.inject(['puppeteer', 'satori'], html)
  if (config.enableRestartCommand && !config.immediateClose) ctx.inject(['puppeteer', 'koishi', 'i18n'], restart)
  if (config.enableKeepAlive && !config.immediateClose) {
    ctx.inject(['puppeteer', 'std:timer'], (ctx) => {
      let running = false
      ctx.std.timer.interval(async () => {
        if (running) return
        running = true
        try {
          await ctx.puppeteer.health()
        } catch (error) {
          loggerOf(ctx).warn('Browser keep-alive failed: %s', error)
        } finally {
          running = false
        }
      }, config.keepAliveInterval)
    })
  }
}
