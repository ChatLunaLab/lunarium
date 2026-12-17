import type { Context } from 'cordis'
import type { Agent } from '@chatluna/agent'
import { DIRECT_TRIGGERS, isDirectTrigger } from '@chatluna/chat'
import type {} from '@chatluna/chat-observer'
import type {} from '@chatluna/engine'
import {
  CHARACTER_ENGINE_ID,
  RHYTHM_BUSY,
  RHYTHM_FLAT,
  RHYTHM_SLEEPING
} from '@chatluna/character'
import { Schema } from '@chatluna/schema'
import { defineTool } from '@chatluna/tool'
import { agentOf } from '@chatluna/utils/agent-local'
import { isRecord } from '@chatluna/utils/object'
import { formatClock, logicalDayKey } from './needs'
import type CharacterWorldService from './service'
import type { ActivityKind, WorldEngineExtensionConfig } from './types'

export const PLAN_ELEMENT = 'plan'
export const WORLD_TOOLS = ['world_look', 'world_interact', 'world_plan', 'world_give_item'] as const

const directTriggersSchema = () =>
  Schema.array(Schema.enum(DIRECT_TRIGGERS))
    .role('select')
    .default([...DIRECT_TRIGGERS])

export const WorldEngineConfigSchema = Schema.object({
  enabled: Schema.boolean().default(true).description('启用角色生活世界联动（接管作息、注入房间与世界日志、启用 <plan> 与世界工具）'),
  injectLogs: Schema.boolean().default(true).description('在每轮提示中注入近期世界事件、自主发现与室友串门日志'),
  logLimit: Schema.natural().min(0).max(8).default(3).description('单轮最多注入的世界日志条数'),
  directTriggers: directTriggersSchema().description('角色处于世界睡眠时段时仍可唤醒的方式')
})

/**
 * Mounts Tier 2 character-engine integration:
 * 1. High-priority rhythm provider (`order: -10`) overriding static `character-rhythm`.
 * 2. Baseline-backed `mood` & `doing` variables via `ctx.character.variable(..., { baseline })`.
 * 3. `<plan>` action element + `world_*` tools allowed in `delegate` mode via `ctx.character.allowTool()`.
 * 4. Compact `<world>` + `<plan>` + recent world log injection into `turn.data.sections`.
 */
export function mountCharacterWorldIntegration(ctx: Context, service: CharacterWorldService): void {
  // 1. High-priority rhythm provider (overrides static character-rhythm order: 100)
  ctx.inject(['chat'], (scope) => {
    scope.chat.rhythm({
      id: 'character-world',
      order: -10,
      rhythm: (identity, now) => {
        const world = service.currentWorld()
        if (!world) return undefined
        const binding = scope.chat.binding(identity)
        if (binding.engine.id !== CHARACTER_ENGINE_ID || !binding.preset.preset) return undefined
        const resident = service.residentOf(binding.preset.preset)
        if (!resident) return undefined
        const block = service.activeBlockOf(resident.presetId, now)
        const kind = block?.current.kind ?? resident.activityKind
        if (kind === 'sleep') return RHYTHM_SLEEPING
        if (kind === 'busy' || kind === 'outing') return RHYTHM_BUSY
        return RHYTHM_FLAT
      }
    })
  })

  // 2. Register world tools + allow them in character delegate mode
  ctx.inject(['tools'], (scope) => {
    registerWorldTools(scope, service)
  })
  ctx.inject(['character'], (scope) => {
    scope.character.allowTool(WORLD_TOOLS)
  })

  // 3. Extend character engine with `world` config section, `<plan>` element, turn injection & baseline takeover
  ctx.inject(['engines', 'character'], (scope) => {
    scope.engines.extend(CHARACTER_ENGINE_ID, {
      id: 'world',
      config: WorldEngineConfigSchema,
      uses: ({ config }) => {
        return isRecord(config) && config['enabled'] === false ? [] : [PLAN_ELEMENT]
      },
      apply(agentScope: Context, extConfig: WorldEngineExtensionConfig) {
        if (!extConfig.enabled) return
        mountPerAgentWorld(agentScope, service, extConfig)
      }
    })
  })
}

function mountPerAgentWorld(ctx: Context, service: CharacterWorldService, config: WorldEngineExtensionConfig): void {
  const agent = agentOf<Agent>(ctx)
  const rawPreset = agent?.options['preset']
  const presetId = typeof rawPreset === 'string' && rawPreset !== '' ? rawPreset : undefined
  if (!agent || !presetId) return

  // Register baseline-backed mood & doing variables scoped to this character preset
  const charSvc = ctx.get('character')
  if (charSvc) {
    charSvc.variable('mood', {
      scope: 'channel',
      owner: presetId,
      optional: true,
      baseline: (_state, now) => {
        const resident = service.residentOf(presetId)
        if (!resident) return undefined
        const block = service.activeBlockOf(presetId, now)
        return {
          value: block?.current.mood ?? resident.mood,
          since: block?.since ?? resident.activityStartedAt
        }
      }
    })
    charSvc.variable('doing', {
      scope: 'channel',
      owner: presetId,
      optional: true,
      baseline: (_state, now) => {
        const resident = service.residentOf(presetId)
        if (!resident) return undefined
        const block = service.activeBlockOf(presetId, now)
        return {
          value: block?.current.activity ?? resident.activity,
          since: block?.since ?? resident.activityStartedAt
        }
      }
    })
  }

  // Register `<plan>` action element
  const chat = ctx.get('chat')
  if (chat) {
    chat.action(PLAN_ELEMENT, {
      description: '调整今天当前/之后的日程安排，或记录明天的约定（仅在聊天里确实约定了事或决定改日程时使用）',
      attrs: Schema.object({
        at: Schema.string().required().description('HH:mm-HH:mm 或 tomorrow HH:mm-HH:mm'),
        activity: Schema.string().required().description('安排内容（20字以内）'),
        kind: Schema.enum(['free', 'busy', 'sleep', 'outing']).default('free'),
        mood: Schema.string().description('可选预期心情')
      }),
      example: '<plan at="20:00-22:00" kind="free" mood="期待" activity="陪大家打游戏"/>',
      prompt:
        '仅当对话中真正约定或改变了今天/明天的计划时，使用 `<plan at="20:00-22:00" kind="free" mood="期待" activity="陪大家打游戏"/>`（也支持 `tomorrow 10:00-12:00`）。不要每次回复都写。',
      run: async (attrs, context) => {
        const at = typeof attrs['at'] === 'string' ? attrs['at'] : ''
        const rawKind = typeof attrs['kind'] === 'string' ? attrs['kind'] : 'free'
        const kind: ActivityKind =
          rawKind === 'sleep' || rawKind === 'busy' || rawKind === 'outing' ? rawKind : 'free'
        const mood = typeof attrs['mood'] === 'string' ? attrs['mood'] : undefined
        const activity = typeof attrs['activity'] === 'string' ? attrs['activity'].trim() : '临时安排'
        await service.applyPlan(presetId, {
          at,
          kind,
          mood,
          activity: activity || '临时安排',
          source: context.sessionId ?? 'chat'
        })
      }
    })
  }

  // System guidance for world continuity (lightweight, static for prefix cache stability)
  const promptSvc = ctx.get('prompt')
  if (promptSvc) {
    promptSvc.block({
      id: `character-world:guide:${presetId}`,
      zone: 'system',
      order: 65,
      content:
        'You live in a persistent cozy home/community shown in `<world>` and `<plan>` inside each turn notice. ' +
        'Treat your current room, activity, weather, items, recent world logs, and roommate visits as real lived experience you can mention naturally when relevant—never force or recite them robotically.'
    })
  }

  // Track which event/share IDs were already injected in this session so we don't spam the same log every turn
  const seenEventIds = new Set<string>()
  const surfacedShareIds = new Set<string>()

  // Sleep interception aligned with active world schedule
  ctx.on('character/before-turn', (turn) => {
    const resident = service.residentOf(presetId)
    if (!resident) return
    const block = service.activeBlockOf(presetId, turn.now)
    const kind = block?.current.kind ?? resident.activityKind
    if (
      kind !== 'sleep' ||
      isDirectTrigger(turn.trigger, config.directTriggers) ||
      turn.input.some((message) => isRecord(message.meta) && message.meta['background'] !== undefined)
    ) {
      return
    }
    const untilText = block ? block.current.end : formatClock(resident.activityUntil)
    return { reason: 'sleeping', detail: `until ${untilText}` }
  })

  // Inject compact `<world>`, `<plan>`, and new world logs/discoveries into `<turn>`
  ctx.on('character/prepare', (turn) => {
    const world = service.currentWorld()
    const resident = service.residentOf(presetId)
    if (!world || !resident) return

    const room = service.roomOf(resident.currentRoomId)
    const obj = resident.currentObjectId ? service.objectOf(resident.currentObjectId) : undefined
    const block = service.activeBlockOf(presetId, turn.now)
    const neighborsHere = service
      .residents()
      .filter((other) => other.presetId !== presetId && other.currentRoomId === resident.currentRoomId)
      .map((other) => other.displayName)

    const worldAttrs = [
      `home="${escapeAttr(world.name)}"`,
      `weather="${escapeAttr(world.weather)}"`,
      room ? `room="${escapeAttr(room.name)}"` : '',
      obj ? `using="${escapeAttr(obj.name)}"` : '',
      `doing="${escapeAttr(resident.activity)}"`,
      `mood="${escapeAttr(resident.mood)}"`,
      neighborsHere.length > 0 ? `with="${escapeAttr(neighborsHere.join(','))}"` : ''
    ].filter(Boolean)

    const sections = turn.data.sections ?? []
    const worldLines: string[] = []

    if (config.injectLogs && config.logLimit > 0) {
      // Unshared autonomous discoveries / visits first
      const freshShares = resident.pendingShares.filter((s) => !s.sharedAt && !surfacedShareIds.has(s.id)).slice(0, 2)
      for (const share of freshShares) {
        surfacedShareIds.add(share.id)
        worldLines.push(`  <note>${escapeText(share.summary)}</note>`)
      }
      // Recent world logs not yet shown in this chat session
      const recentLogs = service
        .eventsForPreset(presetId, config.logLimit + 4)
        .filter((evt) => !seenEventIds.has(evt.id) && evt.kind !== 'schedule')
        .slice(0, config.logLimit)
      for (const evt of recentLogs) {
        seenEventIds.add(evt.id)
        worldLines.push(`  <log kind="${escapeAttr(evt.kind)}" at="${formatClock(evt.createdAt)}">${escapeText(evt.summary)}</log>`)
      }
    }

    if (worldLines.length > 0) {
      sections.push(`<world ${worldAttrs.join(' ')}>\n${worldLines.join('\n')}\n</world>`)
    } else {
      sections.push(`<world ${worldAttrs.join(' ')}/>`)
    }

    if (block) {
      const planAttrs = [
        `now="${escapeAttr(block.current.activity)}"`,
        block.current.detail ? `detail="${escapeAttr(block.current.detail)}"` : '',
        `until="${escapeAttr(block.current.end)}"`,
        block.next ? `next="${escapeAttr(block.next.activity)}"` : ''
      ].filter(Boolean)
      sections.push(`<plan ${planAttrs.join(' ')}/>`)
    }

    turn.data.sections = sections
  })

  // Refresh lastChatAt (prevents idle-day freeze) & clear delivered pendingShares
  ctx.on('character/settle', async ({ turn }) => {
    await service.recordChatInteraction(presetId, turn.now, [...surfacedShareIds])
    surfacedShareIds.clear()
  })
}

function registerWorldTools(ctx: Context, service: CharacterWorldService): void {
  ctx.tools.define(
    defineTool({
      name: 'world_look',
      description: 'Inspect your current room, furniture/objects, personal items, roommates nearby, and recent life logs.',
      args: Schema.object({
        presetId: Schema.string().description('Optional character preset ID; defaults to current resident.')
      }),
      traits: { effect: 'read' },
      run: ({ presetId }) => {
        const resident = presetId ? service.residentOf(presetId) : service.residents()[0]
        if (!resident) return { ok: false, message: 'No active character world initialized yet.' }
        const snapshot = service.snapshot()
        const room = snapshot.rooms.find((r) => r.id === resident.currentRoomId)
        const roomObjects = snapshot.objects
          .filter((o) => o.roomId === resident.currentRoomId)
          .map((o) => ({ id: o.id, name: o.name, pluginKind: o.pluginKind, description: o.description }))
        const items = snapshot.items
          .filter((i) => i.ownerPresetId === resident.presetId || i.roomId === resident.currentRoomId)
          .slice(0, 12)
          .map((i) => ({ name: i.name, kind: i.kind, description: i.description, giftedBy: i.giftedBy }))
        const roommates = snapshot.residents
          .filter((r) => r.presetId !== resident.presetId)
          .map((r) => ({
            name: r.displayName,
            room: snapshot.rooms.find((rm) => rm.id === r.currentRoomId)?.name,
            activity: r.activity,
            mood: r.mood
          }))
        return {
          ok: true,
          world: snapshot.world?.name,
          weather: snapshot.world?.weather,
          room: room?.name,
          activity: resident.activity,
          mood: resident.mood,
          needs: resident.needs,
          objects: roomObjects,
          items,
          roommates,
          recentLogs: service.eventsForPreset(resident.presetId, 5).map((e) => e.summary)
        }
      }
    })
  )

  ctx.tools.define(
    defineTool({
      name: 'world_interact',
      description: 'Move to a room or interact with a furniture/object in the living world.',
      args: Schema.object({
        presetId: Schema.string().description('Character preset ID'),
        roomName: Schema.string().description('Optional room name to move into'),
        objectName: Schema.string().description('Optional object name to use'),
        note: Schema.string().description('Short note describing what you do')
      }),
      run: async ({ presetId, roomName, objectName, note }) => {
        const resident = service.residentOf(presetId) ?? service.residents()[0]
        if (!resident) return { ok: false, message: 'Character world not initialized.' }
        const snapshot = service.snapshot()
        const targetRoom = roomName
          ? snapshot.rooms.find((r) => r.name.includes(roomName) || r.id === roomName)
          : undefined
        const targetObject = objectName
          ? snapshot.objects.find((o) => o.name.includes(objectName) || o.id === objectName)
          : undefined
        return service.interactWithObject({
          presetId: resident.presetId,
          roomId: targetObject?.roomId ?? targetRoom?.id ?? resident.currentRoomId,
          objectId: targetObject?.id,
          note
        })
      }
    })
  )

  ctx.tools.define(
    defineTool({
      name: 'world_plan',
      description: 'Update today’s current/future schedule block or record a plan for tomorrow.',
      args: Schema.object({
        presetId: Schema.string().description('Character preset ID'),
        at: Schema.string().required().description('Time window HH:mm-HH:mm or "tomorrow HH:mm-HH:mm"'),
        activity: Schema.string().required().description('Planned activity (<= 20 chars)'),
        kind: Schema.enum(['free', 'busy', 'sleep', 'outing']).default('free'),
        mood: Schema.string().description('Optional expected mood')
      }),
      run: async ({ presetId, at, activity, kind, mood }) => {
        const resident = service.residentOf(presetId) ?? service.residents()[0]
        if (!resident) return { ok: false, message: 'Character world not initialized.' }
        return service.applyPlan(resident.presetId, { at, activity, kind, mood, source: 'tool' })
      }
    })
  )

  ctx.tools.define(
    defineTool({
      name: 'world_give_item',
      description: 'Store a gift or newly received keepsake from the user into the character’s room & item collection.',
      args: Schema.object({
        presetId: Schema.string().description('Character preset ID'),
        name: Schema.string().required().description('Item name'),
        description: Schema.string().default('来自聊天里的心意礼物'),
        giftedBy: Schema.string().default('user'),
        tags: Schema.array(Schema.string()).default(['gift', 'cozy'])
      }),
      run: async ({ presetId, name, description, giftedBy, tags }) => {
        const resident = service.residentOf(presetId) ?? service.residents()[0]
        if (!resident) return { ok: false, message: 'Character world not initialized.' }
        const item = await service.giftItem({
          presetId: resident.presetId,
          name,
          description,
          giftedBy,
          tags
        })
        return { ok: true, item }
      }
    })
  )
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;')
}

export function todayKeyFor(dayStartHour: number, now = Date.now()): string {
  return logicalDayKey(now, dayStartHour)
}
