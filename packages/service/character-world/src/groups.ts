import type { Context } from 'cordis'
import type {} from '@chatluna/chat'
import type {} from '@chatluna/chat-observer'
import type {} from '@chatluna/character'
import type { RouteIdentity } from '@chatluna/satori'
import type { ChannelExplorationSummary, WorldCharacter, WorldRecord } from './types'

export interface BoundWorldChannel {
  readonly conversationKey: string
  readonly presetId: string
  readonly labelHint: string
  readonly isDirect: boolean
  readonly identity: RouteIdentity
}

export interface GroupExplorationItem {
  readonly conversationKey: string
  readonly label: string
  readonly kind: 'group' | 'private'
  readonly unreadCount: number
  readonly activeSpeakers: readonly string[]
  readonly hotTopics: readonly string[]
  readonly snippet: string
  readonly newestTimestamp: number
}

export interface GroupExplorationResult {
  readonly channels: readonly GroupExplorationItem[]
  readonly updatedCursors: Record<string, number>
  readonly totalUnread: number
  readonly summaryText: string
}

export function extractPlainText(content: unknown): string {
  if (typeof content === 'string') return content.replace(/\s+/g, ' ').trim()
  if (!Array.isArray(content)) return ''
  return content
    .map((part: unknown) => {
      if (!part || typeof part !== 'object') return ''
      const rec = part as Record<string, unknown>
      return typeof rec['text'] === 'string' ? rec['text'] : extractPlainText(rec['content'])
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const STOPWORDS = new Set([
  '今天',
  '明天',
  '什么',
  '怎么',
  '这个',
  '那个',
  '感觉',
  '就是',
  '觉得',
  '可以',
  '没有',
  '一起',
  '大家',
  '我们',
  '你们',
  '哈哈',
  'the',
  'and',
  'for',
  'that',
  'this',
  'with'
])

export function extractHotTopics(texts: readonly string[], limit = 4): string[] {
  const freq = new Map<string, number>()
  for (const text of texts) {
    const cleaned = text.replace(/https?:\/\/\S+/g, ' ').toLowerCase()
    for (const token of cleaned.match(/[\u4e00-\u9fff]{2,4}|[a-z][a-z0-9_-]{2,16}/g) ?? []) {
      if (!STOPWORDS.has(token)) freq.set(token, (freq.get(token) ?? 0) + 1)
    }
  }
  return [...freq]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key]) => key)
}

export async function collectBoundChannelKeys(
  ctx: Context,
  world: WorldRecord,
  presetIds: readonly string[]
): Promise<BoundWorldChannel[]> {
  const chat = ctx.get('chat')
  if (!chat) return []
  const presets = new Set(presetIds)
  const allow = world.settings.browseChannels?.length ? new Set(world.settings.browseChannels) : undefined
  const results: BoundWorldChannel[] = []
  const seen = new Set<string>()
  for await (const place of chat.places({ ns: 'chat.preset', where: (value) => presets.has(value.preset ?? '') })) {
    const binding = chat.binding(place.identity)
    const presetId = binding.preset.preset
    const key = binding.conversationKey
    if (!key || !presetId || !presets.has(presetId) || (allow && !allow.has(key))) continue
    const dedupe = `${presetId}::${key}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    results.push({
      conversationKey: key,
      presetId,
      identity: place.identity,
      isDirect: place.identity.isDirect,
      labelHint: `${place.identity.platform}:${place.identity.channelId ?? place.identity.guildId ?? key}`
    })
    if (results.length >= 40) break
  }
  return results
}

async function readChannelMessages(
  ctx: Context,
  binding: BoundWorldChannel,
  since: number,
  useObserver: boolean,
  limit = 16
) {
  const observer = useObserver ? ctx.get('chatluna:chat_observer') : undefined
  let messages: { speaker: string; text: string; timestamp: number }[] = []
  if (observer) {
    messages = observer
      .recent(binding.conversationKey, { since: since + 1 })
      .filter((m) => !m.recalled && m.time > since)
      .map((m) => ({
        speaker: (m.name ?? m.userId ?? '群友').slice(0, 20),
        text: extractPlainText(m.content),
        timestamp: m.time
      }))
      .filter((m) => m.text.length > 0)
  } else {
    const view = await ctx.get('sessions')?.view(binding.conversationKey)
    if (!view) return []
    for (let from = 0; from < view.length; from += 128) {
      const entries = await view.read({ kind: 'message', from, before: Math.min(from + 128, view.length) })
      for (const entry of entries) {
        if (entry.kind !== 'message' || entry.time <= since) continue
        const text = extractPlainText(entry.message.content)
        if (text) messages.push({ speaker: '群友', text, timestamp: entry.time })
      }
      if (messages.length > limit && messages.at(-1)!.timestamp > messages[limit - 1]!.timestamp) break
    }
  }
  // Consume an entire timestamp boundary so a watermark cannot skip tied messages.
  messages.sort((a, b) => a.timestamp - b.timestamp)
  return messages.filter((m, index) => index < limit || m.timestamp === messages[limit - 1]?.timestamp)
}

export async function listChannelSummaries(
  ctx: Context,
  world: WorldRecord,
  residents: readonly WorldCharacter[],
  options: { readonly presetId?: string; readonly redactPrivate?: boolean } = {}
): Promise<ChannelExplorationSummary[]> {
  const targets = residents.filter((r) => !options.presetId || r.presetId === options.presetId)
  const bindings = await collectBoundChannelKeys(
    ctx,
    world,
    targets.map((r) => r.presetId)
  )
  const results: ChannelExplorationSummary[] = []
  for (const binding of bindings.slice(0, 12)) {
    const cursor = targets.find((r) => r.presetId === binding.presetId)?.channelCursors?.[binding.conversationKey] ?? 0
    const redact = binding.isDirect && options.redactPrivate !== false
    const messages = redact
      ? []
      : await readChannelMessages(ctx, binding, 0, world.settings.allowGroupObserver !== false, 200)
    const latest = messages.slice(-14)
    results.push({
      conversationKey: binding.conversationKey,
      presetId: binding.presetId,
      label: binding.labelHint,
      kind: binding.isDirect ? 'private' : 'group',
      unreadCount: messages.filter((m) => m.timestamp > cursor).length,
      recentMessageCount: messages.length,
      activeSpeakers: [...new Set(latest.map((m) => m.speaker))].slice(0, 5),
      hotTopics: extractHotTopics(latest.map((m) => m.text)),
      lastMessageAt: messages.at(-1)?.timestamp,
      lastBrowsedAt: cursor || undefined,
      snippet: redact
        ? '（私聊内容已隔离）'
        : latest
            .slice(-3)
            .map((m) => `${m.speaker}: ${m.text.slice(0, 48)}`)
            .join(' | ')
    })
  }
  return results.sort((a, b) => b.unreadCount - a.unreadCount)
}

export async function exploreChannelsForResident(
  ctx: Context,
  world: WorldRecord,
  resident: WorldCharacter,
  options: {
    readonly includePrivate?: boolean
    readonly conversationKey?: string
    readonly advanceCursor?: boolean
    readonly now?: number
  } = {}
): Promise<GroupExplorationResult> {
  const bindings = await collectBoundChannelKeys(ctx, world, [resident.presetId])
  const updatedCursors = { ...(resident.channelCursors ?? {}) }
  const items: GroupExplorationItem[] = []
  for (const binding of bindings
    .filter(
      (b) =>
        (!b.isDirect || options.includePrivate === true) &&
        (!options.conversationKey || b.conversationKey === options.conversationKey)
    )
    .slice(0, 6)) {
    const cursor = updatedCursors[binding.conversationKey] ?? 0
    const messages = await readChannelMessages(ctx, binding, cursor, world.settings.allowGroupObserver !== false)
    if (!messages.length) continue
    const newestTimestamp = Math.max(...messages.map((m) => m.timestamp))
    if (options.advanceCursor !== false) updatedCursors[binding.conversationKey] = newestTimestamp
    items.push({
      conversationKey: binding.conversationKey,
      label: binding.labelHint,
      kind: binding.isDirect ? 'private' : 'group',
      unreadCount: messages.length,
      activeSpeakers: [...new Set(messages.map((m) => m.speaker))].slice(0, 5),
      hotTopics: extractHotTopics(messages.map((m) => m.text)),
      snippet: messages
        .slice(-5)
        .map((m) => `${m.speaker}: ${m.text.slice(0, 70)}`)
        .join(' | '),
      newestTimestamp
    })
  }
  return {
    channels: items,
    updatedCursors,
    totalUnread: items.reduce((sum, item) => sum + item.unreadCount, 0),
    summaryText: items.length
      ? items.map((item) => `[${item.label}] 新增 ${item.unreadCount} 条消息：${item.snippet}`).join('\n')
      : '绑定群聊没有新的未读消息。'
  }
}

export function isCharacterRecentlyActive(resident: WorldCharacter, now: number, windowMs = 10 * 60_000): boolean {
  return resident.lastChatAt > 0 && now - resident.lastChatAt < windowMs
}

export async function isResidentMuted(
  ctx: Context,
  world: WorldRecord,
  resident: WorldCharacter,
  now: number
): Promise<boolean> {
  const character = ctx.get('chatluna:character')
  if (!character) return resident.muted === true
  const bindings = await collectBoundChannelKeys(
    ctx,
    { ...world, settings: { ...world.settings, browseChannels: [] } },
    [resident.presetId]
  )
  return bindings.some((b) => character.muteUntil(b.conversationKey) > now)
}
