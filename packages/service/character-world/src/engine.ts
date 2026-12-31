import { formatCalendarPromptContext } from './calendar'
import { dayContextFor } from './novelty'
import type { Context } from 'cordis'
import type { Agent } from '@chatluna/agent'
import { DIRECT_TRIGGERS, isDirectTrigger } from '@chatluna/chat'
import type {} from '@chatluna/chat-observer'
import type {} from '@chatluna/engine'
import type {} from '@chatluna/prompt'
import { CHARACTER_ENGINE_ID, RHYTHM_BUSY, RHYTHM_FLAT, RHYTHM_SLEEPING } from '@chatluna/character'
import { Schema } from '@chatluna/schema'
import { defineTool, type ToolCallContext } from '@chatluna/tool'
import { agentOf } from '@chatluna/utils/agent-local'
import { isRecord } from '@chatluna/utils/object'
import { describeObjectState } from './drivers'
import { formatClock, logicalDayKey, normalizeNeeds, normalizeSleepInfo, weatherLabelFor } from './needs'
import { SLEEP_DEBT_NOTICE_MIN } from './life'
import { activeIncident, MESSY_BELOW } from './household'
import { describeDue, knownSkills, MISS_AFTER_MS } from './personal'
import { lifeOf } from './life'
import { eventSummaryFor, rankShares } from './recall'
import type CharacterWorldService from './service'
import type { ActivityKind, WorldCharacter, WorldEngineExtensionConfig } from './types'

/** Older logs are history, not news; without this a restart would replay them as if they just happened. */
const LOG_WINDOW_MS = 24 * 3_600_000

/** The conversation each agent is having, so a tool knows where a promise was made. */
const conversationOf = new WeakMap<object, string>()

export const PLAN_ELEMENT = 'plan'
export const WORLD_TOOLS = [
  'world_look',
  'world_interact',
  'world_plan',
  'world_give_item',
  'world_order_delivery',
  'world_calendar',
  'world_use_item',
  'world_gift_resident',
  'world_explore_groups',
  'world_diary',
  'world_move',
  'world_outfit',
  'world_phase',
  'world_invite',
  'world_home',
  'world_wish',
  'world_promise'
] as const

const directTriggersSchema = () =>
  Schema.array(Schema.enum(DIRECT_TRIGGERS))
    .role('select')
    .default([...DIRECT_TRIGGERS])

export const WorldEngineConfigSchema = Schema.object({
  enabled: Schema.boolean()
    .default(true)
    .description('启用角色生活世界联动（接管作息、注入房间与世界日志、启用 <plan> 与世界工具）'),
  injectLogs: Schema.boolean()
    .default(true)
    .description('在每轮提示中注入近期世界事件、自主发现、群聊见闻与室友串门日志'),
  logLimit: Schema.natural().min(0).max(8).default(3).description('单轮最多注入的世界日志条数'),
  directTriggers: directTriggersSchema().description('角色处于世界睡眠时段时仍可唤醒的方式')
})

/**
 * Mounts Tier 2 character-engine integration:
 * 1. High-priority rhythm provider (`order: -10`) honoring sleep lock AND groggy wake-up grace window.
 * 2. Baseline-backed `mood` & `doing` variables via `ctx.chatluna.character.variable(..., { baseline })`.
 * 3. `<plan>` action element + `world_*` tools allowed in `delegate` mode via `ctx.chatluna.character.allowTool()`.
 * 4. Compact `<world>` + `<plan>` + sleep/delivery/world-log injection into `turn.data.sections`.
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
        const sleep = normalizeSleepInfo(resident.sleep)
        // If recently woken up and within grace window, stay responsive instead of immediately muting
        if (sleep.state === 'groggy' && sleep.awakeUntil && now < sleep.awakeUntil) {
          return RHYTHM_FLAT
        }
        const block = service.activeBlockOf(resident.presetId, now)
        const kind = block?.current.kind ?? resident.activityKind
        if (kind === 'sleep' || sleep.state === 'asleep') return RHYTHM_SLEEPING
        if (kind === 'busy' || kind === 'outing') return RHYTHM_BUSY
        return RHYTHM_FLAT
      }
    })
  })

  // 2. Register world tools + allow them in character delegate mode
  ctx.inject(['tools'], (scope) => {
    registerWorldTools(scope, service)
  })
  ctx.inject(['chatluna:character'], (scope) => {
    scope.chatluna.character.allowTool(WORLD_TOOLS)
  })

  // 3. Extend character engine with `world` config section, `<plan>` element, turn injection & baseline takeover
  ctx.inject(['engines', 'chatluna:character'], (scope) => {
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
  const engines = ctx.get('engines')
  const presetId = agent ? (engines?.presetOf(agent) ?? agent.options.presetId) : undefined
  if (!agent || !presetId) return

  // Register baseline-backed mood & doing variables scoped to this character preset
  const charSvc = ctx.get('chatluna:character')
  if (charSvc) {
    charSvc.variable('mood', {
      scope: 'channel',
      owner: presetId,
      optional: true,
      baseline: (_state, now) => {
        const resident = service.residentOf(presetId)
        if (!resident) return undefined
        const sleep = normalizeSleepInfo(resident.sleep)
        if (sleep.state === 'groggy') {
          return { value: resident.mood, since: sleep.lastWokenAt ?? resident.activityStartedAt }
        }
        const block = service.activeBlockOf(presetId, now)
        return {
          value: resident.mood || block?.current.mood || '平静',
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
          value: resident.activity || block?.current.activity || '发呆',
          since: resident.activityStartedAt || block?.since || now
        }
      }
    })
  }

  // Register `<plan>` action element
  const chat = ctx.get('chat')
  if (chat) {
    chat.action(PLAN_ELEMENT, {
      description: '调整今天当前/之后的日程安排，或记录未来日期的约定（仅在聊天里确实约定了事或决定改日程时使用）',
      attrs: Schema.object({
        at: Schema.string().required().description('HH:mm-HH:mm 或 tomorrow / +3d / YYYY-MM-DD HH:mm-HH:mm'),
        activity: Schema.string().required().description('安排内容（20字以内）'),
        kind: Schema.enum(['free', 'busy', 'sleep', 'outing']).default('free'),
        mood: Schema.string().description('可选预期心情')
      }),
      example: '<plan at="20:00-22:00" kind="free" mood="期待" activity="陪大家打游戏"/>',
      prompt:
        '仅当对话中真正约定或改变了今天或未来日期的计划时，使用 `<plan at="20:00-22:00" kind="free" mood="期待" activity="陪大家打游戏"/>`（也支持 `tomorrow 10:00-12:00`）。不要每次回复都写。',
      run: async (attrs, context) => {
        const at = typeof attrs['at'] === 'string' ? attrs['at'] : ''
        const rawKind = typeof attrs['kind'] === 'string' ? attrs['kind'] : 'free'
        const kind: ActivityKind = rawKind === 'sleep' || rawKind === 'busy' || rawKind === 'outing' ? rawKind : 'free'
        const mood = typeof attrs['mood'] === 'string' ? attrs['mood'] : undefined
        const activity = typeof attrs['activity'] === 'string' ? attrs['activity'].trim() : '临时安排'
        const result = await service.applyPlan(presetId, {
          at,
          kind,
          mood,
          activity: activity || '临时安排',
          source: context.sessionId ?? 'chat'
        })
        // Thrown errors reach the character, so it does not keep believing in a plan that was refused.
        if (!result.ok) throw new Error(result.message)
      }
    })
  }

  // System guidance for world continuity (static for prefix-cache stability)
  const promptSvc = ctx.get('chatluna:prompt')
  if (promptSvc) {
    promptSvc.block({
      id: `character-world:guide:${presetId}`,
      zone: 'system',
      order: 65,
      content:
        'You live in a persistent cozy home shown in `<world>` and `<plan>` inside each turn notice. ' +
        'Treat your room, current activity, energy, hunger, weather, active food delivery, sleep/grogginess state, recent logs, and roommate visits as genuine lived reality. ' +
        'If `<sleep_notice>` says you were just woken up mid-sleep, react naturally (groggy, sleepy, or grumpy depending on grumpiness and persona) rather than pretending to be wide awake. ' +
        'A `<promise>` was made in this very conversation: keep your own, and never press anyone about theirs. ' +
        'Use `world_look` / `world_interact` / `world_order_delivery` when you genuinely want to inspect or use something in your room.'
    })
  }

  const seenEventIds = new Set<string>()
  const surfacedShareIds = new Set<string>()

  // Sleep interception + realistic wake-up grumpiness & grace window
  ctx.on('character/before-turn', async (turn) => {
    const resident = service.residentOf(presetId)
    if (!resident) return
    const sleep = normalizeSleepInfo(resident.sleep)
    const block = service.activeBlockOf(presetId, turn.now)
    const inSleepWindow = block?.current.kind === 'sleep' || sleep.state === 'asleep'

    // If within wake-up grace window, let follow-up conversation continue without immediate turn-skip
    if (sleep.state === 'groggy' && sleep.awakeUntil && turn.now < sleep.awakeUntil) {
      return
    }

    if (!inSleepWindow) return

    const isBackground = turn.input.some(
      (message) => isRecord(message.meta) && message.meta['background'] !== undefined
    )
    if (isBackground) return

    if (isDirectTrigger(turn.trigger, config.directTriggers)) {
      // User directly woke the sleeping character -> engage groggy state + grumpiness + grace window
      await service.wakeUpResident(presetId, { style: 'chat', now: turn.now })
      return
    }

    const untilText = block ? block.current.end : formatClock(sleep.naturalWakeAt ?? resident.activityUntil)
    return { reason: 'sleeping', detail: `until ${untilText}` }
  })

  // Inject compact `<world>`, `<plan>`, sleep/delivery notices & new world logs into `<turn>`
  ctx.on('character/prepare', (turn) => {
    const world = service.currentWorld()
    const resident = service.residentOf(presetId)
    if (turn.agent) conversationOf.set(turn.agent, turn.conversationKey)
    if (!world || !resident) return

    const hour = new Date(turn.now).getHours()
    const needs = normalizeNeeds(resident.needs)
    const sleep = normalizeSleepInfo(resident.sleep)
    const room = service.roomOf(resident.currentRoomId)
    const obj = resident.currentObjectId ? service.objectOf(resident.currentObjectId) : undefined
    const block = service.activeBlockOf(presetId, turn.now)
    const neighborsHere = service
      .residents()
      .filter((other) => other.presetId !== presetId && other.currentRoomId === resident.currentRoomId)
      .map((other) => other.displayName)

    const occasions = service.upcomingCalendar(presetId, turn.now)
    const dayContext = dayContextFor(world, turn.now, occasions)
    const life = service.lifeContext(presetId, turn.now)
    const upsetWith = service.quarrelsOf(presetId).map((id) => service.residentOf(id)?.displayName ?? id)
    const home = service.household()
    const day = logicalDayKey(turn.now, world.settings.dayStartHour)
    const lastTalk = resident.life?.contacts?.[turn.conversationKey]
    const worldAttrs = [
      `theme="${escapeAttr(dayContext.theme.label)}"`,
      `season="${escapeAttr(dayContext.seasonLabel)}"`,
      `home="${escapeAttr(world.name)}"`,
      `weather="${escapeAttr(world.weatherDetail || weatherLabelFor(world.weather, hour))}"`,
      room ? `room="${escapeAttr(room.name)}"` : '',
      obj ? `using="${escapeAttr(obj.name)}"` : '',
      `doing="${escapeAttr(resident.activity)}"`,
      `mood="${escapeAttr(resident.mood)}"`,
      `energy="${Math.round(needs.energy)}%"`,
      `hunger="${Math.round(needs.hunger)}%"`,
      sleep.state !== 'awake' ? `sleep="${sleep.state}"` : '',
      sleep.grumpiness > 0 ? `grumpiness="${sleep.grumpiness}/3"` : '',
      life?.wearing ? `wearing="${escapeAttr(life.wearing)}"` : '',
      life?.illness ? `health="${escapeAttr(life.illness)}"` : '',
      life && life.sleepDebtMin >= SLEEP_DEBT_NOTICE_MIN
        ? `short_of_sleep="${(life.sleepDebtMin / 60).toFixed(1)}h"`
        : '',
      life && life.phases.length > 0 ? `phase="${escapeAttr(life.phases.join('；'))}"` : '',
      life?.incident ? `happening="${escapeAttr(life.incident)}"` : '',
      home.tidiness < MESSY_BELOW ? 'home_state="messy"' : '',
      home.duty?.presetId === presetId && !home.duty.done ? 'chore_today="your turn to tidy up"' : '',
      life && life.skills.length > 0
        ? `good_at="${escapeAttr(
            knownSkills(lifeOf(resident))
              .slice(0, 3)
              .map((skill) => skill.label)
              .join('；')
          )}"`
        : '',
      life ? `coins="${life.coins}"` : '',
      life?.wish ? `saving_for="${escapeAttr(`${life.wish.name} ${life.coins}/${life.wish.price}`)}"` : '',
      lastTalk !== undefined && turn.now - lastTalk >= MISS_AFTER_MS
        ? `last_talk_here="${Math.floor((turn.now - lastTalk) / 86_400_000)} days ago"`
        : '',
      upsetWith.length > 0 ? `upset_with="${escapeAttr(upsetWith.join(','))}"` : '',
      neighborsHere.length > 0 ? `with="${escapeAttr(neighborsHere.join(','))}"` : ''
    ].filter(Boolean)

    const sections = turn.data.sections ?? []
    const worldLines: string[] = []
    const calendarContext = formatCalendarPromptContext(occasions)
    if (calendarContext) worldLines.push(`  <calendar>${escapeText(calendarContext)}</calendar>`)
    if (resident.lastDream && turn.now - resident.lastDream.createdAt < 12 * 3_600_000)
      worldLines.push(`  <dream>${escapeText(resident.lastDream.content.slice(0, 180))}</dream>`)
    const threads = (resident.storyThreads ?? []).filter((thread) => thread.status === 'active').slice(0, 3)
    for (const thread of threads)
      worldLines.push(
        `  <thread progress="${thread.progress}">${escapeText(`${thread.title}: ${thread.lastStepNote ?? ''}`)}</thread>`
      )

    for (const promise of service.promisesIn(presetId, turn.conversationKey, turn.now))
      worldLines.push(
        `  <promise id="${escapeAttr(promise.id)}" by="${promise.by === 'me' ? 'you' : 'them'}" when="${describeDue(promise.due, day)}">${escapeText(promise.text)}</promise>`
      )

    if (sleep.state === 'groggy') {
      const remainMin = sleep.naturalWakeAt ? Math.max(0, Math.round((sleep.naturalWakeAt - turn.now) / 60_000)) : 0
      const remainText = remainMin >= 60 ? `${Math.floor(remainMin / 60)}小时${remainMin % 60}分` : `${remainMin}分钟`
      worldLines.push(
        `  <sleep_notice>你刚才正熟睡时被吵醒了（今晚第 ${Math.max(1, sleep.disturbedCount)} 次被吵醒，起床气 ${sleep.grumpiness}/3${remainMin > 0 ? `，离自然醒还有约 ${remainText}` : ''}）。你现在迷糊又困，请按人设自然流露困意或起床气，聊完想回去继续睡。</sleep_notice>`
      )
    }

    if (resident.activeDelivery) {
      const order = resident.activeDelivery
      const etaMin = Math.max(0, Math.round((order.arrivesAt - turn.now) / 60_000))
      const statusText =
        order.status === 'ordered'
          ? `配送中（约 ${etaMin} 分钟送到门口）`
          : order.status === 'arrived'
            ? '已送达门口，还没去拿'
            : '正在吃'
      worldLines.push(
        `  <delivery dish="${escapeAttr(order.dish)}" from="${order.orderedBy === 'user' ? '用户投喂' : '自己点的'}" status="${escapeAttr(statusText)}"/>`
      )
    }

    if (config.injectLogs && config.logLimit > 0) {
      const freshShares = rankShares(resident.pendingShares, turn.now)
        .filter((s) => !surfacedShareIds.has(s.id))
        .slice(0, 2)
      const told = new Set(freshShares.map((s) => s.summary))
      for (const share of freshShares) {
        surfacedShareIds.add(share.id)
        worldLines.push(`  <note>${escapeText(share.summary)}</note>`)
      }
      const recentLogs = service
        .eventsForPreset(presetId, 40)
        .filter((evt) => !seenEventIds.has(evt.id) && evt.kind !== 'schedule')
        .filter((evt) => turn.now - evt.createdAt < LOG_WINDOW_MS && !told.has(eventSummaryFor(evt, presetId)))
        .slice(0, config.logLimit)
      for (const evt of recentLogs) {
        seenEventIds.add(evt.id)
        worldLines.push(
          `  <log kind="${escapeAttr(evt.kind)}" at="${formatClock(evt.createdAt)}">${escapeText(eventSummaryFor(evt, presetId))}</log>`
        )
      }
    }

    for (const id of seenEventIds) {
      if (seenEventIds.size <= 200) break
      seenEventIds.delete(id)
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
        block.current.companion
          ? `together_with="${escapeAttr(service.residentOf(block.current.companion)?.displayName ?? block.current.companion)}"`
          : '',
        block.next ? `next="${escapeAttr(block.next.activity)}"` : ''
      ].filter(Boolean)
      sections.push(`<plan ${planAttrs.join(' ')}/>`)
    }

    turn.data.sections = sections
  })

  // Refresh lastChatAt (prevents idle-day freeze), extend groggy grace briefly & clear delivered pendingShares
  ctx.on('character/settle', async ({ turn }) => {
    const background = turn.input.some((message) => isRecord(message.meta) && message.meta['background'] !== undefined)
    await service.recordChatInteraction(
      presetId,
      turn.now,
      [...surfacedShareIds],
      background ? undefined : turn.conversationKey
    )
    surfacedShareIds.clear()
  })
}

function registerWorldTools(ctx: Context, service: CharacterWorldService): void {
  /** The resident making the call. An agent acts as its own character whatever id it passes. */
  const residentFor = (call: ToolCallContext, presetId: string | undefined): WorldCharacter | undefined => {
    const agent = call.agent as Agent | undefined
    const own = agent ? (ctx.get('engines')?.presetOf(agent) ?? agent.options?.presetId) : undefined
    if (own) return service.residentOf(own)
    if (presetId) return service.residentOf(presetId)
    const residents = service.residents()
    return residents.length === 1 ? residents[0] : undefined
  }

  ctx.tools.define(
    defineTool({
      name: 'world_look',
      description:
        'Inspect your current room, furniture/objects (with live state), personal items, vitals, delivery status, or inspect one specific object (e.g. what is currently on the computer screen or inside the fridge).',
      args: Schema.object({
        presetId: Schema.string().description('Optional character preset ID; defaults to current resident.'),
        objectName: Schema.string().description(
          'Optional specific object name to inspect in detail (e.g. "电脑", "冰箱", "手机")'
        )
      }),
      traits: { effect: 'read' },
      run: async ({ presetId, objectName }, call) => {
        const resident = residentFor(call, presetId)
        if (!resident) return NO_RESIDENT
        const snapshot = service.snapshot()

        // If inspecting a specific object, delegate to ObjectDriverRegistry for rich live observation
        if (objectName?.trim()) {
          const target = snapshot.objects.find((o) => o.name.includes(objectName.trim()) || o.id === objectName.trim())
          if (!target) return { ok: false, message: `房间里没找到名为「${objectName}」的物件。` }
          const obs = await service.inspectObject(resident.presetId, target.id)
          return {
            ok: obs.ok,
            object: target.name,
            mode: obs.usedMode,
            driver: obs.driverLabel,
            summary: obs.summary,
            observation: obs.observation,
            state: service.objectOf(target.id)?.state ?? target.state
          }
        }

        const room = snapshot.rooms.find((r) => r.id === resident.currentRoomId)
        const roomObjects = snapshot.objects
          .filter((o) => o.roomId === resident.currentRoomId)
          .map((o) => ({
            id: o.id,
            name: o.name,
            pluginKind: o.pluginKind,
            mode: o.binding?.mode ?? snapshot.world?.settings.defaultObjectMode ?? 'simulator',
            stateSummary: describeObjectState(o) || undefined,
            description: o.description
          }))
        const items = snapshot.items
          .filter((i) => i.ownerPresetId === resident.presetId || i.roomId === resident.currentRoomId)
          .slice(0, 12)
          .map((i) => ({
            id: i.id,
            ownerPresetId: i.ownerPresetId,
            name: i.name,
            kind: i.kind,
            description: i.description,
            giftedBy: i.giftedBy
          }))
        const roommates = snapshot.residents
          .filter((r) => r.presetId !== resident.presetId)
          .map((r) => ({
            presetId: r.presetId,
            name: r.displayName,
            roomId: r.currentRoomId,
            room: snapshot.rooms.find((rm) => rm.id === r.currentRoomId)?.name,
            activity: r.activity,
            mood: r.mood
          }))
        const hour = new Date(snapshot.now).getHours()
        return {
          ok: true,
          world: snapshot.world?.name,
          weather: snapshot.world
            ? snapshot.world.weatherDetail || weatherLabelFor(snapshot.world.weather, hour)
            : undefined,
          time: formatClock(snapshot.now),
          room: room?.name,
          roomId: room?.id,
          rooms: snapshot.rooms.map((r) => ({ id: r.id, name: r.name, kind: r.kind, ownerPresetId: r.ownerPresetId })),
          activity: resident.activity,
          mood: resident.mood,
          sleep: normalizeSleepInfo(resident.sleep),
          life: service.lifeContext(resident.presetId, snapshot.now),
          activeDelivery: resident.activeDelivery,
          needs: normalizeNeeds(resident.needs),
          objects: roomObjects,
          items,
          roommates,
          recentLogs: service.eventsForPreset(resident.presetId, 5).map((e) => eventSummaryFor(e, resident.presetId))
        }
      }
    })
  )

  ctx.tools.define(
    defineTool({
      name: 'world_interact',
      description:
        'Move to a room or interact with a furniture/device object in the living world and receive concrete stateful observation of what happens.',
      args: Schema.object({
        presetId: Schema.string().description('Only needed outside a character conversation; defaults to yourself'),
        roomName: Schema.string().description('Optional room name to move into'),
        objectName: Schema.string().description('Optional object name to use'),
        note: Schema.string().description('What you do or check on this object (e.g. "打开电脑看看上次停在哪个页面")')
      }),
      run: async ({ presetId, roomName, objectName, note }, call) => {
        const resident = residentFor(call, presetId)
        if (!resident) return NO_RESIDENT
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
          note,
          allowWhileGroggy: true
        })
      }
    })
  )

  ctx.tools.define(
    defineTool({
      name: 'world_order_delivery',
      description: 'Order a takeout/food delivery to the home front door (arrives in ~20-30 minutes).',
      args: Schema.object({
        presetId: Schema.string().description('Only needed outside a character conversation; defaults to yourself'),
        dish: Schema.string().required().description('Dish name (e.g. "日式豚骨拉面", "焦糖布丁芭菲")'),
        shop: Schema.string().description('Optional restaurant/shop name'),
        note: Schema.string().description('Optional delivery note')
      }),
      run: async ({ presetId, dish, shop, note }, call) => {
        const resident = residentFor(call, presetId)
        if (!resident) return NO_RESIDENT
        return service.orderDelivery({
          presetId: resident.presetId,
          dish,
          shop,
          note,
          orderedBy: 'resident'
        })
      }
    })
  )

  ctx.tools.define(
    defineTool({
      name: 'world_plan',
      description: 'Update today’s current/future schedule block or record a plan for any future date.',
      args: Schema.object({
        presetId: Schema.string().description('Only needed outside a character conversation; defaults to yourself'),
        at: Schema.string()
          .required()
          .description('Time window HH:mm-HH:mm with optional tomorrow, +3d or YYYY-MM-DD prefix'),
        activity: Schema.string().required().description('Planned activity (<= 20 chars)'),
        kind: Schema.enum(['free', 'busy', 'sleep', 'outing']).default('free'),
        mood: Schema.string().description('Optional expected mood')
      }),
      run: async ({ presetId, at, activity, kind, mood }, call) => {
        const resident = residentFor(call, presetId)
        if (!resident) return NO_RESIDENT
        return service.applyPlan(resident.presetId, { at, activity, kind, mood, source: 'tool' })
      }
    })
  )

  ctx.tools.define(
    defineTool({
      name: 'world_give_item',
      description: 'Store a gift or newly received keepsake from the user into the character’s room & item collection.',
      args: Schema.object({
        presetId: Schema.string().description('Only needed outside a character conversation; defaults to yourself'),
        name: Schema.string().required().description('Item name'),
        description: Schema.string().default('来自聊天里的心意礼物'),
        giftedBy: Schema.string().default('user'),
        tags: Schema.array(Schema.string()).default(['gift', 'cozy'])
      }),
      run: async ({ presetId, name, description, giftedBy, tags }, call) => {
        const resident = residentFor(call, presetId)
        if (!resident) return NO_RESIDENT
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
  ctx.tools.define(
    defineTool({
      name: 'world_calendar',
      description: 'Read your calendar or record a birthday, anniversary, reminder or multi-day commitment.',
      args: Schema.object({
        action: Schema.enum(['list', 'create', 'update', 'delete']).default('list'),
        id: Schema.string(),
        title: Schema.string(),
        date: Schema.string(),
        kind: Schema.enum(['birthday', 'anniversary', 'reminder', 'plan', 'milestone']),
        recurrence: Schema.enum(['none', 'yearly', 'monthly', 'weekly']),
        time: Schema.string(),
        endTime: Schema.string()
      }),
      run: async (
        args: {
          action: 'list' | 'create' | 'update' | 'delete'
          id?: string
          title?: string
          date?: string
          kind?: 'birthday' | 'anniversary' | 'reminder' | 'plan' | 'milestone'
          recurrence?: 'none' | 'yearly' | 'monthly' | 'weekly'
          time?: string
          endTime?: string
        },
        call
      ) => {
        const resident = residentFor(call, undefined)
        if (!resident) return NO_RESIDENT
        if (args.action === 'list')
          return {
            upcoming: service.upcomingCalendar(resident.presetId),
            entries: service.calendarEntries(resident.presetId)
          }
        if (args.action === 'update' || args.action === 'delete') {
          const entry = service.calendarEntries().find((item) => item.id === args.id)
          if (!entry || entry.presetId !== resident.presetId || entry.source === 'builtin')
            return { ok: false, message: 'Only your own calendar entries can be changed' }
          if (args.action === 'delete') {
            await service.deleteCalendar(entry.id)
            return { ok: true }
          }
        }
        return service.upsertCalendar({
          ...args,
          id: args.action === 'create' ? undefined : args.id,
          presetId: resident.presetId
        })
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_use_item',
      description: 'Use an item you own, tasting food or enjoying a keepsake.',
      args: Schema.object({ itemId: Schema.string().required() }),
      run: async ({ itemId }, call) => {
        const resident = residentFor(call, undefined)
        return resident ? service.useItem(resident.presetId, itemId) : NO_RESIDENT
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_gift_resident',
      description: 'Give an owned item to another resident.',
      args: Schema.object({ itemId: Schema.string().required(), recipientPresetId: Schema.string().required() }),
      run: async ({ itemId, recipientPresetId }, call) => {
        const resident = residentFor(call, undefined)
        return resident ? service.transferItem(resident.presetId, recipientPresetId, itemId) : NO_RESIDENT
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_explore_groups',
      description: 'Read unread messages in your bound group chats. Private chats remain isolated.',
      args: Schema.object({ conversationKey: Schema.string() }),
      run: async ({ conversationKey }, call) => {
        const resident = residentFor(call, undefined)
        return resident ? service.exploreGroups(resident.presetId, conversationKey) : NO_RESIDENT
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_diary',
      description: 'Write a personal diary entry in the world timeline.',
      args: Schema.object({ title: Schema.string().required(), content: Schema.string().required() }),
      run: async ({ title, content }, call) => {
        const resident = residentFor(call, undefined)
        return resident ? service.writeDiary(resident.presetId, title, content) : NO_RESIDENT
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_move',
      description: 'Move to a known room while awake.',
      args: Schema.object({ roomId: Schema.string().required(), note: Schema.string() }),
      run: async ({ roomId, note }, call) => {
        const resident = residentFor(call, undefined)
        return resident ? service.moveResident(resident.presetId, roomId, note) : NO_RESIDENT
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_outfit',
      description:
        'Change what you are wearing today, or manage the wardrobe your daily outfit is picked from (tags: spring/summer/autumn/winter, sunny/cloudy/rainy/breezy, celebration).',
      args: Schema.object({
        action: Schema.enum(['wear', 'save', 'remove', 'list']).default('list'),
        outfit: Schema.string().description('Clothing only, e.g. "米色针织衫配格子裙"'),
        tags: Schema.array(Schema.string()).default([])
      }),
      run: async ({ action, outfit, tags }, call) => {
        const resident = residentFor(call, undefined)
        if (!resident) return NO_RESIDENT
        if (action === 'list')
          return { wearing: service.lifeContext(resident.presetId)?.wearing, wardrobe: resident.life?.wardrobe ?? [] }
        if (!outfit?.trim()) return { ok: false, message: 'outfit is required' }
        const life =
          action === 'wear'
            ? await service.wearOutfit(resident.presetId, outfit)
            : action === 'save'
              ? await service.saveWardrobe(resident.presetId, outfit, tags)
              : await service.removeFromWardrobe(resident.presetId, outfit)
        return { ok: true, today: life.outfit?.label, wardrobe: life.wardrobe ?? [] }
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_phase',
      description:
        'Record or end a multi-day phase of your life (exam week, a trip, a project sprint). Daily plans follow it from the next day on.',
      args: Schema.object({
        action: Schema.enum(['list', 'start', 'end']).default('list'),
        id: Schema.string().description('Phase to end'),
        title: Schema.string(),
        from: Schema.string().description('YYYY-MM-DD, tomorrow or +3d; defaults to today'),
        to: Schema.string().description('Last day, same formats'),
        focus: Schema.enum(['busy', 'free']).default('free'),
        note: Schema.string()
      }),
      run: async ({ action, id, title, from, to, focus, note }, call) => {
        const resident = residentFor(call, undefined)
        if (!resident) return NO_RESIDENT
        if (action === 'list') return { phases: resident.life?.phases ?? [] }
        if (action === 'end') {
          if (!id) return { ok: false, message: 'id is required' }
          await service.endPhase(resident.presetId, id)
          return { ok: true }
        }
        if (!title || !to) return { ok: false, message: 'title and to are required' }
        const phase = await service.startPhase(resident.presetId, { title, note, fromDay: from, toDay: to, focus })
        return { ok: true, phase }
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_invite',
      description:
        'Invite a roommate to do something together. They may decline; if they agree it is on both schedules.',
      args: Schema.object({
        recipientPresetId: Schema.string().required(),
        at: Schema.string().required().description('HH:mm-HH:mm with optional tomorrow, +3d or YYYY-MM-DD prefix'),
        activity: Schema.string().required().description('What to do together (<= 20 chars)'),
        kind: Schema.enum(['free', 'outing']).default('free')
      }),
      run: async ({ recipientPresetId, at, activity, kind }, call) => {
        const resident = residentFor(call, undefined)
        return resident
          ? service.planTogether(resident.presetId, recipientPresetId, { at, activity, kind })
          : NO_RESIDENT
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_home',
      description:
        'Look after your shared home: see chores, plant and fridge notes, tidy up, water the plant, or leave a note. Roommates read notes and may mention them, so keep private chats out of them.',
      args: Schema.object({
        action: Schema.enum(['look', 'tidy', 'water', 'note', 'remove_note']).default('look'),
        text: Schema.string().description('Note text'),
        recipientPresetId: Schema.string().description('Roommate the note is for; everyone when omitted'),
        id: Schema.string().description('Your own note to remove')
      }),
      run: async ({ action, text, recipientPresetId, id }, call) => {
        const resident = residentFor(call, undefined)
        if (!resident) return NO_RESIDENT
        const { presetId } = resident
        if (action === 'tidy') return service.tidyHome(presetId)
        if (action === 'water') return service.waterPlant(presetId)
        if (action === 'note') {
          if (!text?.trim()) return { ok: false, message: 'text is required' }
          return { ok: true, note: await service.leaveNote({ from: presetId, to: recipientPresetId, text }) }
        }
        const home = service.household()
        if (action === 'remove_note') {
          if (!home.notes.some((note) => note.id === id && note.from === presetId))
            return { ok: false, message: 'Only your own notes can be removed' }
          await service.removeNote(id!)
          return { ok: true }
        }
        return {
          tidiness: home.tidiness,
          onDuty: home.duty,
          plant: home.plant,
          happening: activeIncident(service.currentWorld(), Date.now())?.label,
          notes: home.notes.filter((note) => !note.to || note.to === presetId || note.from === presetId)
        }
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_wish',
      description:
        'Choose something to save your pocket money for (25 coins a day; takeout costs 18). You buy it on an outing once you can afford it.',
      args: Schema.object({
        action: Schema.enum(['look', 'set', 'clear']).default('look'),
        name: Schema.string(),
        price: Schema.number().description('1-300 coins'),
        tags: Schema.array(Schema.string()).default([])
      }),
      run: async ({ action, name, price, tags }, call) => {
        const resident = residentFor(call, undefined)
        if (!resident) return NO_RESIDENT
        if (action === 'set') {
          if (!name || price === undefined) return { ok: false, message: 'name and price are required' }
          await service.setWish(resident.presetId, { name, price, tags })
        } else if (action === 'clear') await service.setWish(resident.presetId, undefined)
        const life = service.lifeContext(resident.presetId)
        return { ok: true, coins: life?.coins, wish: life?.wish }
      }
    })
  )
  ctx.tools.define(
    defineTool({
      name: 'world_promise',
      description:
        'Remember a promise actually made in this conversation, or settle one that was kept or called off. It is never shown in other chats.',
      args: Schema.object({
        action: Schema.enum(['list', 'add', 'settle']).default('list'),
        id: Schema.string().description('Promise to settle'),
        text: Schema.string().description('Who promised what, e.g. "小明说周末带我看展"'),
        by: Schema.enum(['them', 'me']).default('them'),
        due: Schema.string().description('YYYY-MM-DD, tomorrow or +3d; omit when no day was named')
      }),
      run: async ({ action, id, text, by, due }, call) => {
        const resident = residentFor(call, undefined)
        const conversationKey = call.agent && conversationOf.get(call.agent)
        if (!resident) return NO_RESIDENT
        if (!conversationKey) return { ok: false, message: 'Promises can only be used inside a conversation' }
        if (action === 'add') {
          if (!text?.trim()) return { ok: false, message: 'text is required' }
          return { ok: true, promise: await service.addPromise(resident.presetId, { conversationKey, text, by, due }) }
        }
        if (action === 'settle') {
          if (!id) return { ok: false, message: 'id is required' }
          await service.settlePromise(resident.presetId, id, conversationKey)
          return { ok: true }
        }
        return {
          promises: service.promisesIn(resident.presetId, conversationKey)
        }
      }
    })
  )
}

const NO_RESIDENT = {
  ok: false,
  message: 'No matching resident in the character world. Pass the presetId of an existing resident.'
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
