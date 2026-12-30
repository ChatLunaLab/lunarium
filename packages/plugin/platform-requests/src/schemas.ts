import type { Context } from 'cordis'
import { isBotOnline, type RouteIdentity, routeKeyOf } from '@chatluna/satori'
import { Schema } from '@chatluna/schema'
import type {} from '@chatluna/chat'
import type {} from '@chatluna/permission'
import type {} from '@chatluna/routing'
import type {} from '@chatluna/ui-schema-registry'
import { ANY_BOT, BOT_SCHEMA_NAME, DESTINATION_SCHEMA_NAME, OWNER_DESTINATION } from './config'

const MAX_DESTINATION_CHOICES = 80

/** Register live dynamic schemas for per-bot selection and known review destinations (including owner DM). */
export function registerRequestSchemas(ctx: Context): void {
  ctx.inject(['chatluna:schemas'], (scoped) => {
    scoped.chatluna.schemas.define(BOT_SCHEMA_NAME, () => buildBotSchema(scoped))
    scoped.chatluna.schemas.define(DESTINATION_SCHEMA_NAME, ({ doc, path }) =>
      buildDestinationSchema(scoped, selectedBotForPath(doc, path))
    )

    const invalidateAll = () => {
      scoped.chatluna.schemas.invalidate(BOT_SCHEMA_NAME)
      scoped.chatluna.schemas.invalidate(DESTINATION_SCHEMA_NAME)
    }
    const invalidateDestinations = () => {
      scoped.chatluna.schemas.invalidate(DESTINATION_SCHEMA_NAME)
    }

    scoped.on('bot-added', () => queueMicrotask(invalidateAll))
    scoped.on('bot-removed', invalidateAll)
    scoped.on('bot-status-updated', invalidateAll)
    scoped.on('login-added', invalidateAll)
    scoped.on('login-removed', invalidateAll)
    scoped.on('chatluna/rules-change', invalidateDestinations)
    scoped.on('chatluna/permission-rules', invalidateDestinations)
  })
}

export function buildBotSchema(ctx: Context): Schema {
  const options: Schema[] = [Schema.const(ANY_BOT).description('任意机器人（作为默认兜底规则）')]
  const seen = new Set<string>([ANY_BOT])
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

export interface DestinationOption {
  readonly value: string
  /** One-line text with kind, name, target and bot, for plain selects. */
  readonly label: string
  /** The peer name, or the target ID when the name is unknown. */
  readonly title: string
  /** Target ID and receiving bot, shown under the title in pickers. */
  readonly detail?: string | undefined
  /** The peer's avatar URL from the routing peer store, when known. */
  readonly avatar?: string | undefined
  readonly kind: 'owner' | 'direct' | 'guild'
}

export async function listDestinationOptions(ctx: Context, botFilter?: string): Promise<DestinationOption[]> {
  const parsed = parseBotKey(botFilter)
  const options: DestinationOption[] = [
    {
      value: OWNER_DESTINATION,
      label: '主人私聊（自动读取权限配置）',
      title: '主人私聊',
      detail: '自动读取权限配置',
      kind: 'owner'
    }
  ]
  const seen = new Set<string>([OWNER_DESTINATION])

  const candidates: RouteIdentity[] = []
  const chat = ctx.get('chat')
  if (chat !== undefined) {
    const query = {
      ns: 'chat.engine' as const,
      where: (engine: { id: string; mode?: string }) =>
        engine.id !== 'off' && engine.mode !== 'commands' && engine.mode !== 'silent',
      ...(parsed ? { platform: parsed.platform, selfId: parsed.selfId } : {})
    }
    for await (const place of chat.places(query)) {
      candidates.push(place.identity)
      if (candidates.length >= MAX_DESTINATION_CHOICES) break
    }
  }

  const permissions = ctx.get('permissions')
  if (permissions !== undefined) {
    const bots = parsed
      ? ctx.satori.bots.filter((bot) => bot.platform === parsed.platform && bot.selfId === parsed.selfId)
      : ctx.satori.bots
    for (const bot of bots) {
      if (!bot.platform || !bot.selfId) continue
      const owners = await permissions.owners(bot.platform, bot.selfId).catch(() => [])
      for (const userId of owners) {
        candidates.push({ platform: bot.platform, selfId: bot.selfId, userId, isDirect: true })
      }
    }
  }

  const profiles = await resolvePeerProfiles(ctx, candidates)
  for (const identity of candidates) {
    const key = routeKeyOf(identity)
    if (seen.has(key)) continue
    seen.add(key)
    const kindLabel = identity.isDirect ? '私聊' : '群聊'
    const targetId = identity.isDirect ? (identity.userId ?? '') : (identity.guildId ?? identity.channelId ?? '')
    const profile = profiles.get(peerLookupKey(identity))
    const name = profile?.name?.trim() || undefined
    const avatar = profile?.avatar || undefined
    const botTag = parsed ? '' : ` · ${identity.platform}:${identity.selfId}`
    const label = name ? `[${kindLabel}] ${name} (${targetId})${botTag}` : `[${kindLabel}] ${targetId}${botTag}`
    const detail = name ? `${targetId}${botTag}` : botTag ? botTag.slice(3) : undefined
    options.push({
      value: key,
      label,
      title: name ?? targetId,
      ...(detail === undefined ? {} : { detail }),
      ...(avatar === undefined ? {} : { avatar }),
      kind: identity.isDirect ? 'direct' : 'guild'
    })
  }
  return options
}

export async function buildDestinationSchema(ctx: Context, botFilter?: string): Promise<Schema> {
  const choices = await listDestinationOptions(ctx, botFilter)
  const options: Schema[] = choices.map((choice) => {
    const extra: Record<string, unknown> = { group: choice.kind, title: choice.title }
    if (choice.detail) extra['detail'] = choice.detail
    if (choice.avatar) extra['avatar'] = choice.avatar
    return Schema.const(choice.value).description(choice.label).extra('extra', extra)
  })
  options.push(Schema.string().description('手动输入路由键（如 satori:onebot:botId:user::ownerId）'))
  // A WebUI may render this role as a grouped picker; without one it stays a plain select.
  return Schema.union(options).role(DESTINATION_SCHEMA_NAME)
}

/** Extract the sibling `bot` value when resolving a field inside `rules[i].destination`. */
export function selectedBotForPath(doc: Record<string, unknown>, path?: string): string | undefined {
  if (!path) return undefined
  const match = /(?:^|\.)rules\.(\d+)\.destination$/.exec(path) ?? /(?:^|\.)rules\[(\d+)\]\.destination$/.exec(path)
  if (!match) return undefined
  const index = Number(match[1])
  const rules = doc['rules']
  if (!Array.isArray(rules)) return undefined
  const row: unknown = rules[index]
  if (typeof row !== 'object' || row === null) return undefined
  const bot: unknown = Reflect.get(row, 'bot')
  return typeof bot === 'string' && bot !== '' && bot !== ANY_BOT ? bot : undefined
}

function parseBotKey(botKey?: string): { platform: string; selfId: string } | undefined {
  if (!botKey || botKey === ANY_BOT) return undefined
  const colon = botKey.indexOf(':')
  if (colon <= 0 || colon >= botKey.length - 1) return undefined
  return { platform: botKey.slice(0, colon), selfId: botKey.slice(colon + 1) }
}

function peerLookupKey(identity: RouteIdentity): string {
  const kind = identity.isDirect ? 'user' : identity.guildId ? 'guild' : 'channel'
  const id = identity.isDirect ? (identity.userId ?? '') : (identity.guildId ?? identity.channelId ?? '')
  return `${identity.platform}:${identity.selfId}:${kind}:${id}`
}

async function resolvePeerProfiles(
  ctx: Context,
  identities: readonly RouteIdentity[]
): Promise<Map<string, { name?: string; avatar?: string }>> {
  const peers = ctx.get('chatluna:routing')?.peers
  if (!peers || identities.length === 0) return new Map()
  const keys = [...new Set(identities.map(peerLookupKey))]
  return peers.get(keys).catch(() => new Map())
}
