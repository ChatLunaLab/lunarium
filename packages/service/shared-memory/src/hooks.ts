import type { Context } from 'cordis'
import type { Bot } from '@satorijs/core'
import { isBotOnline, type RouteIdentity, routeIdentityOf } from '@chatluna/satori'
import type { MemoryScope } from '@chatluna/memory'
import type {} from '@chatluna/chat'
import type {} from '@chatluna/chat-observer'
import type {} from '@chatluna/character'
import { botKeyOf, isSharedConversationKey, matchSharingGroup, parseBotKey } from './resolver'
import type { SharingGroup, UserIdentityBinding } from './types'

export interface SharedMemoryHookSource {
  groups(): readonly SharingGroup[]
  userBindings(): readonly UserIdentityBinding[]
  resolveUser(
    platform: string,
    userId: string,
    selfId?: string
  ): { platform: string; userId: string; binding?: UserIdentityBinding | undefined }
  resolveIdentity(conversationKey: string): RouteIdentity | undefined
}

function bindingsForIdentity(source: SharedMemoryHookSource, identity: RouteIdentity): readonly UserIdentityBinding[] {
  const bindings = source.userBindings()
  if (!identity.isDirect || !identity.userId) return bindings
  const resolved = source.resolveUser(identity.platform, identity.userId, identity.selfId)
  if (!resolved.binding || bindings.some((item) => item.id === resolved.binding?.id)) return bindings
  return [...bindings, resolved.binding]
}

/**
 * Attach Koishi/Cordis waterfall & bail hooks onto `@chatluna/memory`, `@chatluna/character`, and `@chatluna/chat`.
 * Disposing this plugin immediately restores isolated per-bot behavior with zero core mutations.
 */
export function registerSharedMemoryHooks(ctx: Context, source: SharedMemoryHookSource): void {
  // 1. Long-term memory scope canonicalization (conversation memory + unified/explicit cross-account user bindings).
  ctx.on('memory/resolve-scope', (scope, next) => {
    const base = next()
    const groups = source.groups()
    let current: MemoryScope = base

    // Remap conversation-scoped memories when the conversation belongs to an enabled sharing group.
    if (current.conversationId && !isSharedConversationKey(current.conversationId)) {
      const identity = source.resolveIdentity(current.conversationId) ?? routeIdentityOf(current.conversationId)
      if (identity) {
        const matched = matchSharingGroup(groups, identity, bindingsForIdentity(source, identity), 'memory')
        if (matched) {
          current = {
            ...current,
            presetId: matched.group.preset || current.presetId,
            conversationId: matched.sharedKey
          }
        }
      }
    }

    // Remap user/speaker scopes through explicit or `@chatluna/identity` cross-account bindings.
    const rawUser = current.userId ?? current.speakerId
    if (rawUser && current.platform) {
      const canonical = source.resolveUser(current.platform, rawUser)
      if (canonical.binding) {
        current = {
          ...current,
          platform: canonical.platform,
          ...(current.userId !== undefined ? { userId: canonical.userId } : {}),
          ...(current.speakerId !== undefined ? { speakerId: canonical.userId } : {})
        }
      }
    }

    return current
  })

  // 2. Character chat memory target canonicalization (`chat_*` / fallback channel cell).
  ctx.on('character/resolve-chat-memory', (target, next) => {
    const base = next()
    if (isSharedConversationKey(base.conversationKey)) return base
    const identity = source.resolveIdentity(base.conversationKey) ?? routeIdentityOf(base.conversationKey)
    if (!identity) return base
    const matched = matchSharingGroup(
      source.groups(),
      identity,
      bindingsForIdentity(source, identity),
      'characterMemory'
    )
    if (!matched) return base
    return {
      conversationKey: matched.sharedKey,
      presetId: matched.group.preset || base.presetId
    }
  })

  // 3. Character person identity canonicalization (impressions, nicknames, facts, favor).
  ctx.on('character/resolve-person', (person, next) => {
    const base = next()
    const canonical = source.resolveUser(base.platform, base.userId)
    if (!canonical.binding) return base
    return {
      preset: base.preset,
      platform: canonical.platform,
      userId: canonical.userId
    }
  })

  // 4. Optional outbound failover bot selection when a group explicitly opts into `failoverDelivery`.
  ctx.on('chat/resolve-bot', (route) => {
    const { platform, selfId } = route.target
    const primary = ctx.satori.bots[botKeyOf(platform, selfId)]
    if (primary && isBotOnline(primary)) return undefined

    const botKey = botKeyOf(platform, selfId)
    for (const group of source.groups()) {
      if (!group.enabled || !group.failoverDelivery) continue
      if (!group.bots.includes(botKey)) continue
      for (const siblingKey of group.bots) {
        if (siblingKey === botKey) continue
        const parsed = parseBotKey(siblingKey)
        if (!parsed || parsed.platform !== platform) continue
        const candidate = ctx.satori.bots[siblingKey]
        if (candidate && isBotOnline(candidate)) return candidate
      }
    }
    return undefined
  })
}

declare module 'cordis' {
  interface Events {
    'chat/resolve-bot'(route: { target: { platform: string; selfId: string } }): Bot | undefined
  }
}
