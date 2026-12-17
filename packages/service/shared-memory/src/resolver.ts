import type { RouteIdentity } from '@chatluna/satori'
import type { SharingGroup, SharingImpact, SharingTarget, SharingTargetKind, UserIdentityBinding } from './types'

export const SHARED_CONVERSATION_PREFIX = 'shared:'

/** Deterministic canonical conversation key for one sharing group + chat target (never embeds `selfId`). */
export function sharedConversationKey(
  groupId: string,
  kind: SharingTargetKind,
  platform: string,
  targetId: string
): string {
  return `${SHARED_CONVERSATION_PREFIX}${encodeURIComponent(groupId)}:${kind}:${encodeURIComponent(platform)}:${encodeURIComponent(targetId)}`
}

export function isSharedConversationKey(key: string): boolean {
  return key.startsWith(SHARED_CONVERSATION_PREFIX)
}

export function botKeyOf(platform: string, selfId: string): string {
  return `${platform}:${selfId}`
}

export function parseBotKey(botKey: string): { platform: string; selfId: string } | undefined {
  const colon = botKey.indexOf(':')
  if (colon <= 0 || colon >= botKey.length - 1) return undefined
  return { platform: botKey.slice(0, colon), selfId: botKey.slice(colon + 1) }
}

function matchBindingList(
  bindings: readonly UserIdentityBinding[],
  platform: string,
  userId: string,
  selfId?: string
): { platform: string; userId: string; binding: UserIdentityBinding } | undefined {
  // 1. Exact (platform, selfId, userId) match wins when selfId is known.
  if (selfId) {
    for (const binding of bindings) {
      for (const account of binding.accounts) {
        if (account.platform === platform && account.userId === userId && account.selfId === selfId) {
          return { platform: binding.canonicalPlatform, userId: binding.canonicalUserId, binding }
        }
      }
    }
  }
  // 2. Platform-wide (or unambiguous single-binding) match; never guess when two bindings conflict.
  const candidates: UserIdentityBinding[] = []
  for (const binding of bindings) {
    for (const account of binding.accounts) {
      if (account.platform !== platform || account.userId !== userId) continue
      if (account.selfId && selfId && account.selfId !== selfId) continue
      candidates.push(binding)
      break
    }
  }
  if (candidates.length === 1) {
    const binding = candidates[0]
    if (binding) return { platform: binding.canonicalPlatform, userId: binding.canonicalUserId, binding }
  }
  return undefined
}

/**
 * Resolve an explicit or unified cross-account user identity binding. Never guesses by nickname: returns the original
 * `(platform, userId)` unchanged when no mapping matches. Explicit (`config`/`database`) bindings take precedence over
 * auto-synced `@chatluna/identity` bindings.
 */
export function resolveCanonicalUser(
  bindings: readonly UserIdentityBinding[],
  platform: string,
  userId: string,
  selfId?: string
): { platform: string; userId: string; binding?: UserIdentityBinding | undefined } {
  const explicit = bindings.filter((item) => item.source !== 'identity')
  const explicitMatch = matchBindingList(explicit, platform, userId, selfId)
  if (explicitMatch) return explicitMatch
  const identity = bindings.filter((item) => item.source === 'identity')
  const identityMatch = matchBindingList(identity, platform, userId, selfId)
  if (identityMatch) return identityMatch
  return { platform, userId }
}

/** Resolve the target chat key (`guild` or `direct`) for a route identity, applying explicit user bindings for DMs. */
export function targetOfIdentity(
  identity: RouteIdentity,
  bindings: readonly UserIdentityBinding[]
): SharingTarget | undefined {
  if (identity.isDirect) {
    if (!identity.userId) return undefined
    const canonical = resolveCanonicalUser(bindings, identity.platform, identity.userId, identity.selfId)
    return { kind: 'direct', platform: canonical.platform, id: canonical.userId }
  }
  const guildId = identity.guildId ?? identity.channelId
  if (!guildId) return undefined
  return { kind: 'guild', platform: identity.platform, id: guildId }
}

/** Check whether a sharing group covers the given bot + chat target. */
export function matchSharingGroup(
  groups: readonly SharingGroup[],
  identity: RouteIdentity,
  bindings: readonly UserIdentityBinding[],
  feature: 'memory' | 'characterMemory' | 'impression'
): { group: SharingGroup; target: SharingTarget; sharedKey: string } | undefined {
  const bot = botKeyOf(identity.platform, identity.selfId)
  const target = targetOfIdentity(identity, bindings)
  if (!target) return undefined

  for (const group of groups) {
    if (!group.enabled || !group.shares[feature]) continue
    if (!group.bots.includes(bot)) continue
    if (group.scopeMode === 'explicit') {
      const matched = group.targets.some(
        (item) => item.kind === target.kind && item.platform === target.platform && item.id === target.id
      )
      if (!matched) continue
    }
    return {
      group,
      target,
      sharedKey: sharedConversationKey(group.id, target.kind, target.platform, target.id)
    }
  }
  return undefined
}

/** Describe sharing impact for a route identity or already-shared conversation key. */
export function impactOfIdentity(
  groups: readonly SharingGroup[],
  identity: RouteIdentity,
  bindings: readonly UserIdentityBinding[]
): SharingImpact | undefined {
  const bot = botKeyOf(identity.platform, identity.selfId)
  const target = targetOfIdentity(identity, bindings)
  if (!target) return undefined
  for (const group of groups) {
    if (!group.enabled) continue
    if (!group.bots.includes(bot)) continue
    if (
      group.scopeMode === 'explicit' &&
      !group.targets.some((item) => item.kind === target.kind && item.platform === target.platform && item.id === target.id)
    ) {
      continue
    }
    return {
      groupId: group.id,
      groupName: group.name || group.id,
      bots: [...group.bots],
      sharedKey: sharedConversationKey(group.id, target.kind, target.platform, target.id),
      shares: { ...group.shares }
    }
  }
  return undefined
}
