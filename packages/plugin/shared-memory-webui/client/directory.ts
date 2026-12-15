import * as React from 'react'
import { request } from '@chatluna/ui-client/client'
import type { BotOptionView } from '../src/types'

export interface DirectoryItem {
  readonly id: string
  readonly platform: string
  readonly name?: string | undefined
  readonly avatar?: string | undefined
}

export interface DirectoryPage {
  readonly items: readonly DirectoryItem[]
  readonly next?: string | undefined
}

export interface DirectoryListQuery {
  readonly kind: 'guild' | 'user'
  readonly platform: string
  readonly selfId: string
  readonly guildId?: string | undefined
  readonly scope?: 'friends' | undefined
  readonly query?: string | undefined
  readonly cursor?: string | undefined
  readonly limit?: number | undefined
}

export function fetchDirectoryList(query: DirectoryListQuery, signal?: AbortSignal): Promise<DirectoryPage> {
  const params = new URLSearchParams({
    kind: query.kind,
    platform: query.platform,
    selfId: query.selfId,
    limit: String(query.limit ?? 50)
  })
  if (query.guildId) params.set('guildId', query.guildId)
  if (query.scope) params.set('scope', query.scope)
  if (query.query) params.set('query', query.query)
  if (query.cursor) params.set('cursor', query.cursor)
  return request<DirectoryPage>(`/api/koishi/entities?${params}`, signal ? { signal } : {})
}

const profileCache = new Map<string, DirectoryItem | null>()
const inflight = new Map<string, Promise<DirectoryItem | null>>()

function lookupEntity(
  kind: 'guild' | 'user',
  platform: string,
  selfId: string,
  id: string
): Promise<DirectoryItem | null> {
  const key = `${kind}:${platform}:${selfId}:${id}`
  if (profileCache.has(key)) return Promise.resolve(profileCache.get(key) ?? null)
  const existing = inflight.get(key)
  if (existing) return existing
  const params = new URLSearchParams({ kind, platform, selfId, id })
  const promise = request<DirectoryItem | null>(`/api/koishi/entity?${params}`)
    .then((data) => {
      profileCache.set(key, data)
      return data
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(key)
    })
  inflight.set(key, promise)
  return promise
}

export function seedDirectoryProfile(kind: 'guild' | 'user', selfId: string, item: DirectoryItem): void {
  profileCache.set(`${kind}:${item.platform}:${selfId}:${item.id}`, item)
}

export function useDirectoryProfile(
  kind: 'guild' | 'user',
  platform: string | undefined,
  id: string | undefined,
  bots: readonly BotOptionView[],
  preferredSelfId?: string | undefined
): DirectoryItem | undefined {
  const selfId =
    preferredSelfId ||
    bots.find((bot) => bot.platform === platform && bot.online)?.selfId ||
    bots.find((bot) => bot.platform === platform)?.selfId
  const cacheKey = platform && selfId && id ? `${kind}:${platform}:${selfId}:${id}` : undefined
  const [item, setItem] = React.useState<DirectoryItem | undefined>(() =>
    cacheKey ? (profileCache.get(cacheKey) ?? undefined) : undefined
  )

  React.useEffect(() => {
    if (!platform || !selfId || !id || !cacheKey) {
      setItem(undefined)
      return
    }
    const cached = profileCache.get(cacheKey)
    if (cached !== undefined) {
      setItem(cached ?? undefined)
      return
    }
    let active = true
    void lookupEntity(kind, platform, selfId, id).then((result) => {
      if (active) setItem(result ?? undefined)
    })
    return () => {
      active = false
    }
  }, [kind, platform, selfId, id, cacheKey])

  return item
}
