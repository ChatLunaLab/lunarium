import type { Context } from 'cordis'
import { isBotOnline } from '@chatluna/satori'
import { Schema } from '@chatluna/schema'
import type {} from '@chatluna/ui-schema-registry'
import { BOTS_SCHEMA_NAME } from './config'

/** Register live dynamic schema for picking member bots in SchemaForm. */
export function registerSharedMemorySchemas(ctx: Context): void {
  ctx.inject(['chatluna:schemas'], (scoped) => {
    scoped.chatluna.schemas.define(BOTS_SCHEMA_NAME, () => buildBotChoiceSchema(scoped))
    const invalidate = () => scoped.chatluna.schemas.invalidate(BOTS_SCHEMA_NAME)
    scoped.on('bot-added', () => queueMicrotask(invalidate))
    scoped.on('bot-removed', invalidate)
    scoped.on('bot-status-updated', invalidate)
    scoped.on('login-added', invalidate)
    scoped.on('login-removed', invalidate)
  })
}

export function buildBotChoiceSchema(ctx: Context): Schema {
  const options: Schema[] = []
  const seen = new Set<string>()
  for (const bot of ctx.satori.bots) {
    if (!bot.platform || !bot.selfId) continue
    const key = `${bot.platform}:${bot.selfId}`
    if (seen.has(key)) continue
    seen.add(key)
    const nick = bot.user?.nick || bot.user?.name
    const status = isBotOnline(bot) ? '在线' : '离线'
    const label = nick ? `${nick} (${key} · ${status})` : `${key} (${status})`
    options.push(Schema.const(key).description(label))
  }
  options.push(Schema.string().description('手动输入（platform:selfId）'))
  return Schema.union(options)
}
