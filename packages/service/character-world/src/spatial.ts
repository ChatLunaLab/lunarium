import type { Agent } from '@chatluna/agent'
import type {} from '@chatluna/schedule'
import type {} from '@chatluna/chat-observer'
import type {} from '@chatluna/character'
import type {} from '@chatluna/engine'
import { collectBoundChannelKeys } from './groups'
import { randomUUID } from 'node:crypto'
import type { Context, Disposable } from 'cordis'
import type {} from '@chatluna/chat'
import type {} from '@chatluna/draw'
import type {} from '@chatluna/memory'
import type {} from '@chatluna/tool'
import type {} from '@chatluna/tts'
import { detached } from '@chatluna/utils'
import { isRecord } from '@chatluna/utils/object'
import type { WorldStore } from './database'
import { logicalDayKey } from './needs'
import type {
  ObjectPluginKind,
  WorldCharacter,
  WorldEventKind,
  WorldItem,
  WorldObject,
  WorldObjectAdapter
} from './types'

/**
 * Plugin Spatialization layer: maps real ChatLuna plugin outputs (draw, speak, web search, memory, schedule)
 * onto physical Smart Objects inside each resident's room so the world reflects real usage automatically.
 */
export class SpatialObserver {
  private readonly channelPulses = new Map<string, number>()
  private readonly adapters = new Map<string, WorldObjectAdapter>()

  constructor(
    private readonly ctx: Context,
    private readonly store: WorldStore,
    private readonly onNotify: (reason: string, presetId?: string) => void
  ) {}

  registerAdapter(adapter: WorldObjectAdapter): Disposable {
    return this.ctx.effect(() => {
      this.adapters.set(adapter.id, adapter)
      return () => {
        this.adapters.delete(adapter.id)
      }
    }, `character-world:adapter:${adapter.id}`)
  }

  listAdapters(): readonly WorldObjectAdapter[] {
    return [...this.adapters.values()]
  }

  mountObservers(): void {
    // 1. Photo Album / Easel ← chat/after-draw
    this.ctx.on('chat/after-draw', (payload) => {
      detached(this.ctx, 'world spatial draw archive', async () => {
        const char = this.resolveResidentForSession(payload.session)
        if (!char || !this.store.world) return
        const promptText = payload.prompt.trim().slice(0, 120)
        const firstImage = payload.result.images?.[0]
        const imageSource =
          isRecord(firstImage) && typeof firstImage['url'] === 'string' ? firstImage['url'] : undefined
        await this.recordPluginActivity({
          char,
          pluginKinds: ['album', 'easel'],
          eventKind: 'draw',
          title: `相册新画作`,
          content: promptText || '绘制了一张新图片并放进相册。',
          summary: `画了一张「${promptText.slice(0, 24) || '新图'}」放进相册`,
          item: {
            name: promptText.slice(0, 24) || '画作收藏',
            kind: 'artwork',
            description: promptText || '由画架生成的图片收藏。',
            tags: ['art', 'draw', 'photo'],
            ...(imageSource ? { meta: { url: imageSource } } : {})
          }
        })
      })
    })

    // 2. Microphone ← chat/after-speak
    this.ctx.on('chat/after-speak', (payload) => {
      detached(this.ctx, 'world spatial speak log', async () => {
        const char = this.resolveResidentForSession(payload.session)
        if (!char || !this.store.world) return
        const text = payload.text.trim().slice(0, 100)
        await this.recordPluginActivity({
          char,
          pluginKinds: ['microphone'],
          eventKind: 'voice',
          title: '语音记录',
          content: text || '录了一段语音消息。',
          summary: `用麦克风发了一段语音：「${text.slice(0, 24)}」`
        })
      })
    })

    // 3. Computer / Bookshelf / Calendar ← chatluna/tool-after
    this.ctx.on('chatluna/tool-after', (hook) => {
      if (!this.store.world) return
      const toolName = hook.tool.name
      if (toolName.startsWith('world_')) return
      const mapped = mapToolToSpatial(toolName)
      if (!mapped) return
      detached(this.ctx, `world spatial tool ${toolName}`, async () => {
        const agent = hook.agent as Agent | undefined
        const presetId = agent ? (this.ctx.get('engines')?.presetOf(agent) ?? agent.options.presetId) : undefined
        const char = presetId
          ? this.store.characters.get(presetId)
          : this.store.characters.size === 1
            ? [...this.store.characters.values()][0]
            : undefined
        if (!char) return
        const argHint = extractArgHint(hook.input)
        await this.recordPluginActivity({
          char,
          pluginKinds: mapped.pluginKinds,
          eventKind: mapped.eventKind,
          title: mapped.title,
          content: argHint ? `${toolName}: ${argHint}` : `使用了 ${toolName}`,
          summary: argHint ? `${mapped.verb}「${argHint.slice(0, 28)}」` : `${mapped.verb}`,
          ...(mapped.bookmark && argHint
            ? {
                item: {
                  name: `书签：${argHint.slice(0, 24)}`,
                  kind: 'bookmark' as const,
                  description: argHint,
                  tags: ['search', 'tech', 'curiosity']
                }
              }
            : {})
        })
      })
    })

    this.ctx.on('chatluna/schedule-fire', ({ job, cause }) => {
      detached(this.ctx, 'world schedule firing', async () => {
        const char = job.target
          ? this.resolveResidentForSession(job.target.identity)
          : await this.resolveConversation(job.conversationKey)
        if (!char) return
        await this.recordPluginActivity({
          char,
          pluginKinds: ['calendar'],
          eventKind: 'schedule_fire',
          title: '定时任务触发',
          content: job.action.kind === 'wake' ? job.action.reason : job.action.prompt.slice(0, 240),
          summary: `定时任务 ${job.id} (${cause})`
        })
      })
    })
    this.ctx.on('chatluna/schedule-change', () => this.onNotify('spatial:schedule-change'))
    this.ctx.on('chatluna/observed-settled', ({ conversationKey, message }) => {
      if (message.self || message.recalled) return
      detached(this.ctx, 'world observed channel pulse', async () => {
        const world = this.store.world
        if (!world || world.settings.allowGroupObserver === false) return
        const bindings = await collectBoundChannelKeys(this.ctx, world, [...this.store.characters.keys()])
        const binding = bindings.find((b) => b.conversationKey === conversationKey && !b.isDirect)
        if (!binding) return
        const key = `${binding.presetId}:${conversationKey}`
        if (message.time - (this.channelPulses.get(key) ?? 0) < 5 * 60_000) return
        this.channelPulses.set(key, message.time)
        if (this.channelPulses.size > 80) this.channelPulses.delete(this.channelPulses.keys().next().value!)
        const char = this.store.characters.get(binding.presetId)
        if (char)
          await this.recordPluginActivity({
            char,
            pluginKinds: ['phone'],
            eventKind: 'channel_pulse',
            title: '群聊有新动静',
            content: `${binding.labelHint}有新的群聊消息。`,
            summary: '绑定群聊有新动静，空闲时可以看看'
          })
      })
    })
    this.ctx.on('chatluna-character/status-change', ({ conversationKey, subject, scope, key, value }) => {
      if (key !== 'mood' && key !== 'doing') return
      detached(this.ctx, 'world character status change', async () => {
        const char =
          scope === 'person' ? this.store.characters.get(subject) : await this.resolveConversation(conversationKey)
        if (!char || typeof value !== 'string' || normalizeSleeping(char)) return
        const latest = this.store.characters.get(char.presetId) ?? char
        await this.store.saveCharacter({
          ...latest,
          ...(key === 'mood' ? { mood: value.slice(0, 32) } : { activity: value.slice(0, 32) })
        })
        this.onNotify('spatial:status', char.presetId)
      })
    })
    this.ctx.on('chatluna-character/mute', ({ conversationKey, until }) => {
      detached(this.ctx, 'world character mute change', async () => {
        const char = await this.resolveConversation(conversationKey)
        if (char) {
          await this.store.saveCharacter({
            ...(this.store.characters.get(char.presetId) ?? char),
            muted: until > Date.now()
          })
          this.onNotify('spatial:mute', char.presetId)
        }
      })
    })
    this.ctx.on('chat/conversation-deleted', ({ conversationKey }) => {
      detached(this.ctx, 'world channel cursor cleanup', async () => {
        for (const char of this.store.characters.values()) {
          if (!char.channelCursors || !(conversationKey in char.channelCursors)) continue
          const channelCursors = { ...char.channelCursors }
          delete channelCursors[conversationKey]
          this.channelPulses.delete(`${char.presetId}:${conversationKey}`)
          await this.store.saveCharacter({ ...char, channelCursors })
        }
        this.onNotify('spatial:channel-deleted')
      })
    })

    // 4. Bookshelf ← chatluna/memory-change
    this.ctx.on('chatluna/memory-change', () => {
      const world = this.store.world
      if (!world) return
      detached(this.ctx, 'world spatial memory badge', async () => {
        for (const obj of this.store.objects.values()) {
          if (obj.pluginKind === 'bookshelf') {
            await this.store.saveObject({
              ...obj,
              badgeCount: Math.min(99, obj.badgeCount + 1),
              lastUsedAt: Date.now()
            })
          }
        }
        this.onNotify('spatial:memory')
      })
    })
  }

  private async recordPluginActivity(params: {
    char: WorldCharacter
    pluginKinds: readonly ObjectPluginKind[]
    eventKind: WorldEventKind
    title: string
    content: string
    summary: string
    item?: {
      name: string
      kind: WorldItem['kind']
      description: string
      tags: readonly string[]
      meta?: Record<string, string | number | boolean>
    }
  }): Promise<void> {
    const world = this.store.world
    if (!world) return
    const now = Date.now()
    const day = logicalDayKey(now, world.settings.dayStartHour)
    const obj = this.findResidentObject(params.char, params.pluginKinds)

    if (obj) {
      await this.store.saveObject({
        ...obj,
        badgeCount: Math.min(99, obj.badgeCount + 1),
        lastUsedAt: now,
        lastUsedBy: params.char.presetId
      })
    }

    if (params.item) {
      await this.store.saveItem({
        id: `item_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        ownerPresetId: params.char.presetId,
        roomId: obj?.roomId ?? params.char.homeRoomId,
        objectId: obj?.id,
        name: params.item.name,
        kind: params.item.kind,
        description: params.item.description,
        tags: params.item.tags,
        lureWeights: { [params.item.tags[0] ?? 'curiosity']: 1.2 },
        ...(params.item.meta ? { meta: params.item.meta } : {}),
        createdAt: now
      })
    }

    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: params.char.presetId,
      roomId: obj?.roomId ?? params.char.homeRoomId,
      objectId: obj?.id,
      kind: params.eventKind,
      title: params.title,
      content: params.content,
      summary: params.summary,
      day,
      createdAt: now
    })
    this.onNotify(`spatial:${params.eventKind}`, params.char.presetId)
  }

  private findResidentObject(char: WorldCharacter, kinds: readonly ObjectPluginKind[]): WorldObject | undefined {
    const all = [...this.store.objects.values()]
    return (
      all.find((obj) => obj.roomId === char.homeRoomId && kinds.includes(obj.pluginKind)) ??
      all.find((obj) => obj.roomId === char.currentRoomId && kinds.includes(obj.pluginKind)) ??
      all.find((obj) => kinds.includes(obj.pluginKind))
    )
  }

  private resolveResidentForSession(
    session: Parameters<import('@chatluna/chat').ChatService['binding']>[0] | undefined
  ): WorldCharacter | undefined {
    const chat = this.ctx.get('chat')
    if (chat && session) {
      try {
        const binding = chat.binding(session)
        if (binding.preset.preset) {
          const found = this.store.characters.get(binding.preset.preset)
          if (found) return found
        }
      } catch {
        // fall through to first resident
      }
    }
    return this.store.characters.size === 1 && !session ? [...this.store.characters.values()][0] : undefined
  }

  private async resolveConversation(key?: string): Promise<WorldCharacter | undefined> {
    const world = this.store.world
    if (!world || !key) return undefined
    const bindings = await collectBoundChannelKeys(
      this.ctx,
      { ...world, settings: { ...world.settings, browseChannels: [] } },
      [...this.store.characters.keys()]
    )
    const binding = bindings.find((entry) => entry.conversationKey === key)
    return binding ? this.store.characters.get(binding.presetId) : undefined
  }
}

function mapToolToSpatial(
  name: string
):
  | { pluginKinds: ObjectPluginKind[]; eventKind: WorldEventKind; title: string; verb: string; bookmark?: boolean }
  | undefined {
  if (name === 'web_search' || name === 'fetch' || name.includes('search')) {
    return {
      pluginKinds: ['computer'],
      eventKind: 'search',
      title: '电脑搜索记录',
      verb: '用电脑检索了',
      bookmark: true
    }
  }
  if (name.startsWith('memory_') || name === 'remember' || name === 'recall') {
    return { pluginKinds: ['bookshelf'], eventKind: 'memory', title: '书架记忆更新', verb: '整理了记忆' }
  }
  if (name.startsWith('schedule_') || name === 'wakeup') {
    return { pluginKinds: ['calendar'], eventKind: 'plan', title: '日历日程记录', verb: '在日历上记下了' }
  }
  return undefined
}

function extractArgHint(args: unknown): string {
  if (!isRecord(args)) return ''
  for (const key of ['query', 'url', 'prompt', 'content', 'reason', 'title', 'text']) {
    const val = args[key]
    if (typeof val === 'string' && val.trim() !== '') return val.trim().slice(0, 120)
  }
  return ''
}

function normalizeSleeping(char: WorldCharacter): boolean {
  return char.sleep?.state === 'asleep' || char.activityKind === 'sleep'
}
