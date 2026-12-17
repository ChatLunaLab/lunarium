import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { Schema } from '@chatluna/schema'
import type {} from '@chatluna/core'
import type {} from '@chatluna/memory'
import type {} from '@chatluna/tool'
import type {} from '@chatluna/chat'
import type { WorldStore } from './database'
import {
  applyNeedEffects,
  deriveMoodLabel,
  inHourWindow,
  logicalDayKey,
  upsertThought
} from './needs'
import { appendPendingShare } from './simulator'
import type {
  WorldCharacter,
  WorldEvent,
  WorldItem,
  WorldObject,
  WorldRecord
} from './types'

const AutonomousDecisionSchema = Schema.object({
  action: Schema.enum([
    'idle',
    'web_search',
    'write_diary',
    'leave_note',
    'draw_sketch',
    'reflect_memory',
    'outing_discovery',
    'tidy_room'
  ]).description('Choose idle if nothing interesting needs to happen right now'),
  queryOrTopic: Schema.string().default('').description('Search query (for web_search), art prompt (for draw_sketch), or topic'),
  title: Schema.string().default('').description('Short title for the note, diary, sketch, or keepsake'),
  content: Schema.string().default('').description('In-character reflection, diary text, note, or discovery story'),
  shareSummary: Schema.string().default('').description('One casual sentence to mention next time you chat with the user'),
  salience: Schema.number().default(0.4).description('0..1 importance; >= 0.85 may proactively message user if allowed')
})

interface AutonomousDecision {
  action:
    | 'idle'
    | 'web_search'
    | 'write_diary'
    | 'leave_note'
    | 'draw_sketch'
    | 'reflect_memory'
    | 'outing_discovery'
    | 'tidy_room'
  queryOrTopic?: string
  title?: string
  content?: string
  shareSummary?: string
  salience?: number
}

export interface AutonomousRunResult {
  readonly ran: boolean
  readonly action: string
  readonly reason?: string
  readonly event?: WorldEvent
  readonly item?: WorldItem
}

/**
 * Tier 1 preset-coupled autonomous heartbeat:
 * runs only in `autonomous` mode (or manual trigger), respects quiet hours, idle-day freeze,
 * daily per-resident budget caps, and OpenClaw-style default-silent (`NO_REPLY`) accumulation.
 */
export class AutonomousHeartbeat {
  constructor(
    private readonly ctx: Context,
    private readonly store: WorldStore
  ) {}

  async runForResident(
    world: WorldRecord,
    char: WorldCharacter,
    options: { now?: number; force?: boolean; presetPersona?: string } = {}
  ): Promise<AutonomousRunResult> {
    const now = options.now ?? Date.now()
    const force = options.force === true
    const day = logicalDayKey(now, world.settings.dayStartHour)

    if (!force && world.settings.mode !== 'autonomous') {
      return { ran: false, action: 'idle', reason: 'mode-not-autonomous' }
    }
    if (!force && char.activityKind === 'sleep') {
      return { ran: false, action: 'idle', reason: 'sleeping' }
    }
    const hour = new Date(now).getHours()
    if (!force && inHourWindow(hour, world.settings.quietHours)) {
      return { ran: false, action: 'idle', reason: 'quiet-hours' }
    }
    const idleDays = (now - char.lastChatAt) / (24 * 3_600_000)
    if (!force && idleDays > world.settings.idleFreezeDays) {
      return { ran: false, action: 'idle', reason: 'idle-frozen' }
    }
    const callsToday = char.dailyLlmDay === day ? char.dailyLlmCalls : 0
    if (!force && callsToday >= world.settings.dailyLlmBudgetPerResident) {
      return { ran: false, action: 'idle', reason: 'daily-budget-reached' }
    }
    if (!force && now - char.lastAutonomousAt < world.settings.autonomousIntervalMin * 60_000) {
      return { ran: false, action: 'idle', reason: 'cooldown' }
    }

    const chatluna = this.ctx.get('chatluna')
    if (!chatluna) {
      return { ran: false, action: 'idle', reason: 'llm-unavailable' }
    }

    const room = this.store.rooms.get(char.currentRoomId) ?? this.store.rooms.get(char.homeRoomId)
    const roomObjects = [...this.store.objects.values()].filter((obj) => obj.roomId === room?.id)
    const charItems = [...this.store.items.values()]
      .filter((item) => item.ownerPresetId === char.presetId || item.roomId === char.homeRoomId)
      .slice(0, 8)
    const recentEvents = this.store.events
      .filter((evt) => evt.presetId === char.presetId)
      .slice(0, 6)
    const canSearch = world.settings.allowAutonomousSearch && this.hasTool('web_search')
    const memorySnippets = await this.readRecentMemorySnippets(char.presetId)

    const prompt = [
      `You are "${char.displayName}" living in "${world.name}". It is your free time right now.`,
      options.presetPersona ? `Persona core:\n${options.presetPersona.slice(0, 600)}` : '',
      `Traits: ${char.personaProfile.traits.join(', ') || 'natural'}`,
      `Voice style: ${char.personaProfile.voiceHint}`,
      `Curiosity topics: ${char.personaProfile.curiosityTopics.join(', ')}`,
      `Current room: ${room?.name ?? 'Room'} (${room?.description ?? ''})`,
      `Available room objects: ${roomObjects.map((o) => `${o.name}[${o.pluginKind}]`).join(', ')}`,
      `Your items & user gifts: ${charItems.map((i) => `${i.name}(${i.kind})`).join(', ') || 'none'}`,
      `Current mood: ${char.mood}; needs: energy=${Math.round(char.needs.energy)}, curiosity=${Math.round(char.needs.curiosity)}, creativity=${Math.round(char.needs.creativity)}, social=${Math.round(char.needs.social)}`,
      `Weather: ${world.weather}`,
      memorySnippets.length > 0 ? `Recent memories from bookshelf:\n${memorySnippets.join('\n')}` : '',
      recentEvents.length > 0 ? `Recent life logs (avoid repeating!):\n${recentEvents.map((e) => `- ${e.summary}`).join('\n')}` : '',
      `Allowed autonomous actions: ${[
        'idle',
        ...(canSearch ? ['web_search (secretly search something you are curious about on your desk computer)'] : []),
        'write_diary',
        'leave_note (leave a sticky note on the desk for the user)',
        'draw_sketch',
        'reflect_memory',
        'outing_discovery (short outing to bring back a keepsake/postcard)',
        'tidy_room'
      ].join(', ')}`,
      'Decide ONE authentic, persona-faithful thing to do right now (or idle if nothing feels natural). Stay strictly in character.'
    ]
      .filter(Boolean)
      .join('\n\n')

    let decision: AutonomousDecision
    try {
      decision = await chatluna.extract<AutonomousDecision>(AutonomousDecisionSchema, {
        prompt,
        system:
          'You control one character’s autonomous free-time heartbeat in a cozy virtual world. Return concise, grounded, in-character JSON.',
        model: world.settings.model || '@chat'
      })
    } catch (error) {
      this.ctx.logger.warn('Autonomous heartbeat failed for %s: %s', char.presetId, String(error))
      return { ran: false, action: 'idle', reason: 'llm-error' }
    }

    let nextChar: WorldCharacter = {
      ...char,
      lastAutonomousAt: now,
      dailyLlmDay: day,
      dailyLlmCalls: callsToday + 1
    }

    if (decision.action === 'idle') {
      await this.store.saveCharacter(nextChar)
      return { ran: true, action: 'idle' }
    }

    const outcome = await this.executeDecision(world, nextChar, decision, now, day)
    const needs = applyNeedEffects(nextChar.needs, outcome.needDelta, 30)
    const thoughts = upsertThought(
      nextChar.thoughts,
      {
        id: `th_${randomUUID().slice(0, 6)}`,
        category: outcome.thoughtCategory,
        label: outcome.event.title.slice(0, 32),
        valence: 11,
        createdAt: now,
        expiresAt: now + 10 * 3_600_000,
        source: `autonomous:${decision.action}`
      },
      now
    )
    const shareText = decision.shareSummary?.trim() || outcome.event.summary
    const salience = Math.max(0, Math.min(1, decision.salience ?? 0.55))
    const pendingShares = appendPendingShare(nextChar.pendingShares, {
      id: `share_${randomUUID().slice(0, 6)}`,
      eventId: outcome.event.id,
      summary: shareText,
      salience,
      createdAt: now
    })

    nextChar = {
      ...nextChar,
      currentObjectId: outcome.targetObject?.id ?? nextChar.currentObjectId,
      activity: outcome.activityLabel,
      activityDetail: outcome.event.content.slice(0, 140),
      needs,
      thoughts,
      mood: deriveMoodLabel(needs, thoughts, now),
      pendingShares
    }
    await this.store.saveCharacter(nextChar)
    await this.store.appendEvent(outcome.event)
    if (outcome.item) await this.store.saveItem(outcome.item)
    if (outcome.targetObject) {
      await this.store.saveObject({
        ...outcome.targetObject,
        badgeCount: outcome.targetObject.badgeCount + 1,
        lastUsedAt: now,
        lastUsedBy: char.presetId
      })
    }

    // Optional proactive outreach only when explicitly enabled, high-salience, and outside quiet hours
    if (world.settings.allowProactiveShare && salience >= 0.85 && !inHourWindow(hour, world.settings.quietHours)) {
      await this.tryProactiveShare(nextChar, shareText)
    }

    return {
      ran: true,
      action: decision.action,
      event: outcome.event,
      item: outcome.item
    }
  }

  private async executeDecision(
    world: WorldRecord,
    char: WorldCharacter,
    decision: AutonomousDecision,
    now: number,
    day: string
  ): Promise<{
    event: WorldEvent
    item?: WorldItem
    targetObject?: WorldObject
    activityLabel: string
    needDelta: Partial<WorldCharacter['needs']>
    thoughtCategory: 'discovery' | 'creative' | 'routine'
  }> {
    const findObject = (pluginKind: WorldObject['pluginKind']) =>
      [...this.store.objects.values()].find(
        (obj) => obj.pluginKind === pluginKind && (obj.roomId === char.homeRoomId || obj.roomId === char.currentRoomId)
      ) ?? [...this.store.objects.values()].find((obj) => obj.pluginKind === pluginKind)

    if (decision.action === 'web_search') {
      const computer = findObject('computer')
      const query = decision.queryOrTopic?.trim() || char.personaProfile.curiosityTopics[0] || '今日趣事'
      const searchSnippet = await this.runReadOnlySearch(query)
      const summary = decision.content?.trim() || searchSnippet || `悄悄在电脑上搜索了「${query}」`
      const item: WorldItem = {
        id: `item_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        ownerPresetId: char.presetId,
        roomId: computer?.roomId ?? char.homeRoomId,
        objectId: computer?.id,
        name: `书签：${query.slice(0, 24)}`,
        kind: 'bookmark',
        description: summary.slice(0, 280),
        tags: ['search', 'curiosity', 'tech'],
        lureWeights: { curiosity: 1.25 },
        meta: { query },
        createdAt: now
      }
      return {
        targetObject: computer,
        item,
        activityLabel: `查「${query.slice(0, 12)}」`,
        needDelta: { curiosity: 24, mood: 10 },
        thoughtCategory: 'discovery',
        event: {
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: computer?.roomId ?? char.homeRoomId,
          objectId: computer?.id,
          kind: 'search',
          title: `偷偷搜了「${query.slice(0, 20)}」`,
          content: searchSnippet ? `搜索词：${query}\n发现：${searchSnippet}\n感想：${summary}` : summary,
          summary: `在电脑上查了「${query.slice(0, 20)}」`,
          day,
          createdAt: now,
          meta: { query }
        }
      }
    }

    if (decision.action === 'write_diary' || decision.action === 'leave_note') {
      const diary = findObject('diary')
      const isNote = decision.action === 'leave_note'
      const title = decision.title?.trim() || (isNote ? '留在桌角的小便签' : `${day} 随笔`)
      const content = decision.content?.trim() || '今天屋里很安静，记下此刻的小心情。'
      const item: WorldItem | undefined = isNote
        ? {
            id: `item_${randomUUID().slice(0, 8)}`,
            worldId: world.id,
            ownerPresetId: char.presetId,
            roomId: diary?.roomId ?? char.homeRoomId,
            objectId: diary?.id,
            name: title,
            kind: 'note',
            description: content,
            tags: ['diary', 'note', 'quiet'],
            lureWeights: { diary: 1.2 },
            createdAt: now
          }
        : undefined
      return {
        targetObject: diary,
        item,
        activityLabel: isNote ? '写便利贴' : '写日记',
        needDelta: { mood: 14, comfort: 12, creativity: 10 },
        thoughtCategory: 'creative',
        event: {
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: diary?.roomId ?? char.homeRoomId,
          objectId: diary?.id,
          kind: 'diary',
          title,
          content,
          summary: isNote ? `在桌角留了一张便签「${title}」` : `写了一篇日记「${title}」`,
          day,
          createdAt: now
        }
      }
    }

    if (decision.action === 'draw_sketch') {
      const easel = findObject('album') ?? findObject('easel')
      const title = decision.title?.trim() || '午后小涂鸦'
      const content = decision.content?.trim() || decision.queryOrTopic?.trim() || '随手画下了此刻窗外的光影。'
      const item: WorldItem = {
        id: `item_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        ownerPresetId: char.presetId,
        roomId: easel?.roomId ?? char.homeRoomId,
        objectId: easel?.id,
        name: title,
        kind: 'artwork',
        description: content,
        tags: ['art', 'draw', 'creative'],
        lureWeights: { art: 1.3 },
        createdAt: now
      }
      return {
        targetObject: easel,
        item,
        activityLabel: '画架涂鸦',
        needDelta: { creativity: 26, mood: 14 },
        thoughtCategory: 'creative',
        event: {
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: easel?.roomId ?? char.homeRoomId,
          objectId: easel?.id,
          kind: 'draw',
          title: `新草稿：${title}`,
          content,
          summary: `在画架上画了「${title}」收进相册`,
          day,
          createdAt: now
        }
      }
    }

    if (decision.action === 'reflect_memory') {
      const shelf = findObject('bookshelf')
      const title = decision.title?.trim() || '翻看书架上的旧记忆'
      const content = decision.content?.trim() || '翻到了几张夹在书里的旧便签，心里暖暖的。'
      return {
        targetObject: shelf,
        activityLabel: '翻书回味',
        needDelta: { comfort: 16, mood: 12, curiosity: 10 },
        thoughtCategory: 'routine',
        event: {
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: shelf?.roomId ?? char.homeRoomId,
          objectId: shelf?.id,
          kind: 'memory',
          title,
          content,
          summary: `在书架前翻看记忆：${title}`,
          day,
          createdAt: now
        }
      }
    }

    if (decision.action === 'outing_discovery') {
      const door = findObject('door')
      const title = decision.title?.trim() || '出门带回的小纪念'
      const content = decision.content?.trim() || '出门转了一圈，顺手捡回了一件有趣的小物。'
      const item: WorldItem = {
        id: `item_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        ownerPresetId: char.presetId,
        roomId: char.homeRoomId,
        objectId: door?.id,
        name: title,
        kind: 'postcard',
        description: content,
        tags: ['outing', 'discovery', 'photo'],
        lureWeights: { outing: 1.25 },
        createdAt: now
      }
      return {
        targetObject: door,
        item,
        activityLabel: '出门寻宝',
        needDelta: { curiosity: 20, mood: 18, energy: -10 },
        thoughtCategory: 'discovery',
        event: {
          id: `evt_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          presetId: char.presetId,
          roomId: char.homeRoomId,
          objectId: door?.id,
          kind: 'discovery',
          title: `带回「${title}」`,
          content,
          summary: `出门散步带回了「${title}」`,
          day,
          createdAt: now
        }
      }
    }

    // tidy_room
    const title = decision.title?.trim() || '收拾整理房间'
    const content = decision.content?.trim() || '把桌面和抱枕重新摆整齐了，房间清爽了不少。'
    return {
      activityLabel: '整理房间',
      needDelta: { comfort: 18, mood: 10, energy: -6 },
      thoughtCategory: 'routine',
      event: {
        id: `evt_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        presetId: char.presetId,
        roomId: char.homeRoomId,
        kind: 'activity',
        title,
        content,
        summary: `把房间重新整理了一遍`,
        day,
        createdAt: now
      }
    }
  }

  private hasTool(name: string): boolean {
    const tools = this.ctx.get('tools')
    return tools ? tools.list().some((tool) => tool.name === name) : false
  }

  private async runReadOnlySearch(query: string): Promise<string | undefined> {
    const tools = this.ctx.get('tools')
    if (!tools) return undefined
    try {
      const record = await tools.execute({
        name: 'web_search',
        args: { query, limit: 3 },
        signal: AbortSignal.timeout(15_000)
      })
      if (!record.ok) return undefined
      const text = typeof record.value === 'string' ? record.value : JSON.stringify(record.value)
      return text.slice(0, 400)
    } catch {
      return undefined
    }
  }

  private async readRecentMemorySnippets(presetId: string): Promise<string[]> {
    const memory = this.ctx.get('memory')
    if (!memory) return []
    try {
      const page = await memory.list({ presetId, limit: 4 })
      return page.items.map((item) => `- ${item.content.slice(0, 100)}`)
    } catch {
      return []
    }
  }

  private async tryProactiveShare(char: WorldCharacter, summary: string): Promise<void> {
    const chat = this.ctx.get('chat')
    if (!chat) return
    try {
      for await (const place of chat.places({
        ns: 'chat.preset',
        where: (value) => value?.preset === char.presetId
      })) {
        await chat.wake(place.identity, {
          reason: `world-share: ${summary}`,
          by: 'character-world'
        })
        break
      }
    } catch (error) {
      this.ctx.logger.debug('Proactive world share skipped for %s: %s', char.presetId, String(error))
    }
  }
}
