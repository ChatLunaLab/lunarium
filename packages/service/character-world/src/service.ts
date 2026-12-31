import { randomUUID } from 'node:crypto'
import { type Context, type Disposable, Service } from 'cordis'
import { detached } from '@chatluna/utils'
import { AutonomousHeartbeat, type AutonomousRunResult } from './autonomous'
import {
  buildResidentForExistingWorld,
  collectCharacterPresets,
  type GenerateDraftInput,
  generateWorldDraft
} from './bootstrap'
import { defineWorldTables, WorldStore } from './database'
import {
  type AvailableToolSummary,
  type BoundChannelSummary,
  ObjectDriverRegistry,
  type RegisteredDriverSummary
} from './drivers'
import { mountCharacterWorldIntegration } from './engine'
import {
  applyNeedEffects,
  deriveMoodLabel,
  initialWeatherFor,
  logicalDayKey,
  normalizeSleepInfo,
  timeOfDayOf,
  upsertThought
} from './needs'
import { arrangeObjects, instantiateObject } from './objects'
import { appendPendingShare } from './recall'
import { ScheduleManager } from './schedule'
import { WorldSimulator } from './simulator'
import { SpatialObserver } from './spatial'
import { fetchLocationWeather } from './weather'
import {
  type CharacterWorldServiceConfig,
  DEFAULT_WORLD_SETTINGS,
  type ObjectDriverMode,
  type ObjectObservation,
  type PresetSummary,
  type ResidentSleepInfo,
  type WakeUpStyle,
  type WorldChangeEvent,
  type WorldCharacter,
  type WorldDeliveryOrder,
  type WorldDraft,
  type WorldEvent,
  type WorldItem,
  type WorldObject,
  type WorldObjectAdapter,
  type WorldObjectBinding,
  type WorldObjectDriver,
  type WorldRecord,
  type WorldRoom,
  type WorldScheduleRecord,
  type WorldSettings,
  type WorldSnapshot
} from './types'

export default class CharacterWorldService extends Service {
  private readonly store: WorldStore
  private readonly schedules: ScheduleManager
  private readonly simulator: WorldSimulator
  private readonly drivers: ObjectDriverRegistry
  private readonly autonomous: AutonomousHeartbeat
  private readonly spatial: SpatialObserver
  private readonly drafts = new Map<string, WorldDraft>()
  private readonly serviceConfig: CharacterWorldServiceConfig
  private advancing: Promise<unknown> = Promise.resolve()
  private advancingCount = 0

  constructor(ctx: Context, config: CharacterWorldServiceConfig) {
    super(ctx, 'chatluna:character_world')
    this.serviceConfig = config
    this.store = new WorldStore(ctx)
    this.drivers = new ObjectDriverRegistry(ctx)
    this.schedules = new ScheduleManager(ctx, this.store, this.drivers)
    this.simulator = new WorldSimulator(ctx, this.store, this.schedules)
    this.autonomous = new AutonomousHeartbeat(ctx, this.store, this.drivers)
    this.spatial = new SpatialObserver(ctx, this.store, (reason, presetId) => this.emitChange(reason, presetId))

    defineWorldTables(ctx)
    this.spatial.mountObservers()
    mountCharacterWorldIntegration(ctx, this)

    ctx.effect(() => {
      let stopped = false
      detached(ctx, 'character-world load', async () => {
        await this.store.load()
        if (stopped || !this.store.world) return
        await this.tick()
      })

      const intervalMs = Math.max(1, config.tickMinutes) * 60_000
      const timer = setInterval(() => {
        // A slow model can outlast the interval; the next tick catches up on its own.
        if (stopped || !this.store.world || this.advancingCount > 0) return
        detached(ctx, 'character-world periodic tick', async () => {
          await this.tick()
        })
      }, intervalMs)

      return () => {
        stopped = true
        clearInterval(timer)
      }
    }, 'character-world:loop')
  }

  // ── Queries ───────────────────────────────────────────────────────────────

  async ready(): Promise<void> {
    await this.store.load()
  }

  currentWorld(): WorldRecord | undefined {
    return this.store.world
  }

  residents(): readonly WorldCharacter[] {
    return [...this.store.characters.values()]
  }

  residentOf(presetId: string): WorldCharacter | undefined {
    return this.store.characters.get(presetId)
  }

  roomOf(roomId: string): WorldRoom | undefined {
    return this.store.rooms.get(roomId)
  }

  objectOf(objectId: string): WorldObject | undefined {
    return this.store.objects.get(objectId)
  }

  activeBlockOf(presetId: string, now = Date.now()) {
    const world = this.store.world
    if (!world) return undefined
    const day = logicalDayKey(now, world.settings.dayStartHour)
    const record = this.store.schedules.get(this.store.scheduleKey(world.id, presetId, day))
    return this.schedules.activeBlockOf(record, world.settings.dayStartHour, now)
  }

  eventsForPreset(presetId: string, limit = 12): readonly WorldEvent[] {
    return this.store.events
      .filter((evt) => evt.presetId === presetId || evt.partnerPresetId === presetId)
      .slice(0, limit)
  }

  listPresets(): PresetSummary[] {
    const existing = new Set(this.store.characters.keys())
    return collectCharacterPresets(this.ctx, existing)
  }

  listAvailableTools(): readonly AvailableToolSummary[] {
    return this.drivers.listAvailableTools()
  }

  listObjectDrivers(): readonly RegisteredDriverSummary[] {
    return this.drivers.listDrivers()
  }

  async listBoundChannels(presetId?: string): Promise<readonly BoundChannelSummary[]> {
    return this.drivers.listBoundChannels(presetId)
  }

  snapshot(now = Date.now()): WorldSnapshot {
    return {
      world: this.store.world,
      rooms: [...this.store.rooms.values()],
      objects: [...this.store.objects.values()].map((obj) => ({
        ...obj,
        reservedBy: this.store.occupantsOf(obj.id)
      })),
      residents: [...this.store.characters.values()],
      items: [...this.store.items.values()].sort((a, b) => b.createdAt - a.createdAt),
      relations: [...this.store.relations.values()],
      schedules: [...this.store.schedules.values()],
      events: [...this.store.events],
      now,
      timeOfDay: timeOfDayOf(now)
    }
  }

  timeline(options: { day?: string; presetId?: string; kind?: string; limit?: number } = {}): readonly WorldEvent[] {
    const limit = Math.max(1, Math.min(200, options.limit ?? 80))
    return this.store.events
      .filter((evt) => {
        if (options.day && evt.day !== options.day) return false
        if (options.presetId && evt.presetId !== options.presetId && evt.partnerPresetId !== options.presetId)
          return false
        if (options.kind && evt.kind !== options.kind) return false
        return true
      })
      .slice(0, limit)
  }

  // ── Onboarding Draft Wizard & World Lifecycle ─────────────────────────────

  async generateDraft(input: GenerateDraftInput): Promise<WorldDraft> {
    await this.store.load()
    const presets = this.listPresets()
    const draft = await generateWorldDraft(this.ctx, input, presets, {
      mode: this.serviceConfig.defaultMode,
      tickIntervalMin: this.serviceConfig.tickMinutes,
      idleFreezeDays: this.serviceConfig.idleFreezeDays,
      dailyLlmBudgetPerResident: this.serviceConfig.dailyLlmBudget,
      model: this.serviceConfig.model,
      smallModel: this.serviceConfig.smallModel
    })
    this.drafts.set(draft.id, draft)
    return draft
  }

  getDraft(draftId: string): WorldDraft | undefined {
    return this.drafts.get(draftId)
  }

  async commitDraft(draft: WorldDraft, now = Date.now()): Promise<WorldSnapshot> {
    return this.advance(() => this.runCommit(draft, now))
  }

  private async runCommit(draft: WorldDraft, now: number): Promise<WorldSnapshot> {
    await this.store.load()
    const hour = new Date(now).getHours()
    const worldRecord: WorldRecord = {
      id: draft.id,
      name: draft.name.trim() || '角色世界',
      description: draft.description.trim(),
      template: draft.template,
      weather: initialWeatherFor(hour),
      weatherUpdatedAt: now,
      settings: { ...DEFAULT_WORLD_SETTINGS, ...draft.settings },
      createdAt: now,
      updatedAt: now
    }
    const residents = draft.residents.map((resident) => ({
      ...resident,
      activityStartedAt: now,
      activityUntil: now,
      lastChatAt: now,
      lastTickAt: now
    }))
    await this.store.replaceAll({
      world: worldRecord,
      rooms: draft.rooms,
      objects: draft.objects,
      characters: residents,
      items: draft.items,
      relations: draft.relations
    })
    this.drafts.delete(draft.id)

    for (const resident of residents) {
      await this.schedules.ensureToday(worldRecord, resident, now)
    }
    // Immediately align residents with real clock / sleep schedule
    await this.simulator.tickWorld(now, { allowSocialLlm: false })
    this.emitChange('world:committed')
    return this.snapshot(now)
  }

  async updateSettings(patch: Partial<WorldSettings>): Promise<WorldRecord> {
    await this.store.load()
    const world = this.store.world
    if (!world) throw new Error('Character world has not been initialized yet.')
    const prevLocation = world.settings.weatherLocation?.trim() ?? ''
    const prevSource = world.settings.weatherSource ?? 'auto'
    const nextSettings: WorldSettings = { ...world.settings, ...patch }
    const nextLocation = nextSettings.weatherLocation?.trim() ?? ''
    const nextSource = nextSettings.weatherSource ?? 'auto'

    let updated: WorldRecord = {
      ...world,
      settings: nextSettings,
      ...(nextLocation === '' || nextSource === 'virtual' ? { weatherDetail: undefined } : {}),
      updatedAt: Date.now()
    }
    await this.store.saveWorld(updated)

    if (nextLocation && nextSource !== 'virtual' && (nextLocation !== prevLocation || nextSource !== prevSource)) {
      const res = await this.refreshWeather()
      if (res.world) updated = res.world
    }

    this.emitChange('world:settings')
    return updated
  }

  /** Refresh world weather on demand (uses configured location via LLM+search / direct HTTP, or rotates virtual weather). */
  async refreshWeather(now = Date.now()): Promise<{ ok: boolean; message: string; world?: WorldRecord }> {
    await this.store.load()
    const world = this.store.world
    if (!world) return { ok: false, message: '世界尚未初始化' }

    const location = world.settings.weatherLocation?.trim()
    const source = world.settings.weatherSource ?? 'auto'
    const hour = new Date(now).getHours()

    if (location && source !== 'virtual') {
      const fetched = await fetchLocationWeather(this.ctx, location, {
        source,
        model: world.settings.smallModel || world.settings.model,
        now
      })
      if (fetched) {
        const updated: WorldRecord = {
          ...(this.store.world ?? world),
          weather: fetched.weather,
          weatherDetail: fetched.detail,
          weatherUpdatedAt: now,
          updatedAt: now
        }
        await this.store.saveWorld(updated)
        this.emitChange('weather:refreshed')
        return {
          ok: true,
          message: `已更新实况天气（${fetched.source === 'llm_search' ? '搜索+模型' : '直查'}）：${fetched.detail}`,
          world: updated
        }
      }
      return { ok: false, message: `未能查到「${location}」的实况天气，将保留当前天气` }
    }

    const updated: WorldRecord = {
      ...world,
      weather: initialWeatherFor(hour),
      weatherDetail: undefined,
      weatherUpdatedAt: now,
      updatedAt: now
    }
    await this.store.saveWorld(updated)
    this.emitChange('weather:refreshed')
    return { ok: true, message: '已切换为虚拟昼夜天气', world: updated }
  }

  async moveInPreset(presetId: string, now = Date.now()): Promise<WorldCharacter> {
    await this.store.load()
    const world = this.store.world
    if (!world) throw new Error('Character world has not been initialized yet.')
    const existing = this.store.characters.get(presetId)
    if (existing) return existing

    const preset = this.listPresets().find((item) => item.id === presetId) ?? {
      id: presetId,
      name: presetId,
      description: '',
      persona: '',
      interests: [],
      busyWindows: [],
      residentInWorld: false
    }
    const built = buildResidentForExistingWorld({
      worldId: world.id,
      preset,
      existingRooms: [...this.store.rooms.values()],
      existingResidents: [...this.store.characters.values()],
      template: world.template,
      dayStartHour: world.settings.dayStartHour,
      now
    })

    const hub = [...this.store.rooms.values()].find((r) => !r.ownerPresetId)
    if (hub) {
      await this.store.saveRoom({
        ...hub,
        connectedRoomIds: [...new Set([...hub.connectedRoomIds, built.room.id])]
      })
    }
    await this.store.saveRoom(built.room)
    for (const obj of built.objects) await this.store.saveObject(obj)
    for (const item of built.items) await this.store.saveItem(item)
    for (const rel of built.relations) await this.store.saveRelation(rel)
    await this.store.saveCharacter(built.character)
    await this.schedules.ensureToday(world, built.character, now)
    await this.simulator.stepSingleResident(world, built.character, now)

    const day = logicalDayKey(now, world.settings.dayStartHour)
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: built.character.presetId,
      roomId: built.room.id,
      kind: 'activity',
      title: `${built.character.displayName} 搬进了${world.name}`,
      content: `${built.character.displayName}收拾好了「${built.room.name}」，正式成为新住户！`,
      summary: `新住户 ${built.character.displayName} 搬进来了`,
      day,
      createdAt: now
    })
    this.emitChange('resident:move-in', presetId)
    return this.store.characters.get(presetId) ?? built.character
  }

  // ── Simulation Ticks, Sleep, Delivery & Regeneration ──────────────────────

  async tick(
    now = Date.now(),
    options: { allowAutonomous?: boolean; allowSocialLlm?: boolean; forceStep?: boolean } = {}
  ): Promise<WorldSnapshot> {
    return this.advance(() => this.runTick(now, options))
  }

  /** Runs one world step at a time: overlapping steps would charge needs and encounters twice. */
  private async advance<T>(run: () => Promise<T>): Promise<T> {
    this.advancingCount += 1
    const turn = this.advancing.then(run)
    this.advancing = turn.catch(() => undefined)
    try {
      return await turn
    } finally {
      this.advancingCount -= 1
    }
  }

  private async runTick(
    now: number,
    options: { allowAutonomous?: boolean; allowSocialLlm?: boolean; forceStep?: boolean }
  ): Promise<WorldSnapshot> {
    await this.store.load()
    const world = this.store.world
    if (!world) return this.snapshot(now)

    await this.simulator.tickWorld(now, {
      allowSocialLlm: options.allowSocialLlm ?? true,
      forceStep: options.forceStep
    })

    if ((options.allowAutonomous ?? true) && world.settings.mode === 'autonomous') {
      const presetsById = new Map(this.listPresets().map((p) => [p.id, p]))
      for (const resident of this.store.characters.values()) {
        await this.autonomous.runForResident(world, resident, {
          now,
          presetPersona: presetsById.get(resident.presetId)?.persona
        })
      }
    }

    this.emitChange('world:tick')
    return this.snapshot(now)
  }

  /** Fast-forward world simulation by `minutes` (e.g. +30 min) so delivery/needs/activities visibly progress. */
  async advanceTime(minutes = 30, baseNow = Date.now()): Promise<WorldSnapshot> {
    return this.advance(() => this.runAdvanceTime(minutes, baseNow))
  }

  private async runAdvanceTime(minutes: number, baseNow: number): Promise<WorldSnapshot> {
    await this.store.load()
    const world = this.store.world
    if (!world) return this.snapshot(baseNow)
    const clamped = Math.max(5, Math.min(240, Math.round(minutes)))
    const simulatedNow = baseNow + clamped * 60_000
    await this.simulator.tickWorld(simulatedNow, { allowSocialLlm: false, forceStep: true })
    this.emitChange('world:advanced')
    return this.snapshot(simulatedNow)
  }

  /** Wake up a sleeping resident with realistic sleep-inertia & grumpiness ("起床气") + awake grace window. */
  async wakeUpResident(
    presetId: string,
    options: { style?: WakeUpStyle; message?: string; now?: number } = {}
  ): Promise<{ ok: boolean; message: string; grumpiness: number; sleep?: ResidentSleepInfo }> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) return { ok: false, message: '未找到角色', grumpiness: 0 }

    const now = options.now ?? Date.now()
    const style: WakeUpStyle = options.style ?? 'gentle'
    const prevSleep = normalizeSleepInfo(resident.sleep)
    const block = this.activeBlockOf(presetId, now)
    const isSleepTime = prevSleep.state === 'asleep' || block?.current.kind === 'sleep'

    if (!isSleepTime && prevSleep.state === 'awake') {
      return { ok: true, message: `${resident.displayName}现在本来就是醒着的`, grumpiness: 0, sleep: prevSleep }
    }

    const naturalWakeAt = prevSleep.naturalWakeAt ?? block?.until ?? now + 2 * 3_600_000
    const remainingMin = Math.max(0, (naturalWakeAt - now) / 60_000)
    const hour = new Date(now).getHours()
    const isDeepNight = hour >= 1 && hour < 6
    const nextDisturbed = prevSleep.disturbedCount + 1

    let grumpiness = 1
    if (style === 'abrupt') grumpiness += 1
    if (isDeepNight && remainingMin >= 90) grumpiness += 1
    if (nextDisturbed >= 2) grumpiness += 1
    if (style === 'gentle' && remainingMin < 45 && nextDisturbed === 1) grumpiness = 0
    grumpiness = Math.max(0, Math.min(3, grumpiness))

    const graceMin = Math.max(5, world.settings.wakeGraceMinutes ?? 15)
    const nextSleep: ResidentSleepInfo = {
      state: 'groggy',
      asleepSince: prevSleep.asleepSince,
      naturalWakeAt,
      inertiaUntil: now + 25 * 60_000,
      awakeUntil: now + graceMin * 60_000,
      grumpiness,
      disturbedCount: nextDisturbed,
      wokenBy: style,
      lastWokenAt: now
    }

    const moodPenalty = grumpiness === 0 ? -2 : grumpiness === 1 ? -6 : grumpiness === 2 ? -12 : -18
    const thoughtLabel =
      grumpiness >= 3
        ? '半夜被反复吵醒，起床气快压不住了'
        : grumpiness === 2
          ? '正熟睡时被叫醒，好困有点起床气'
          : grumpiness === 1
            ? '被吵醒了，眼睛都还没睁开'
            : '迷迷糊糊醒了过来'

    const needs = applyNeedEffects(resident.needs, { mood: moodPenalty, comfort: -6 }, 15)
    const thoughts = upsertThought(
      resident.thoughts,
      {
        id: `th_${randomUUID().slice(0, 6)}`,
        category: 'sleep',
        label: thoughtLabel,
        valence: moodPenalty,
        createdAt: now,
        expiresAt: now + 4 * 3_600_000,
        source: `wakeup:${style}`
      },
      now
    )
    const mood = deriveMoodLabel(needs, thoughts, now, nextSleep)
    const updated: WorldCharacter = {
      ...resident,
      activity: grumpiness >= 2 ? '被吵醒（有点起床气）' : '迷糊醒着',
      activityDetail: options.message?.trim() || thoughtLabel,
      activityKind: 'free',
      activityStartedAt: now,
      activityUntil: nextSleep.awakeUntil!,
      mood,
      needs,
      sleep: nextSleep,
      thoughts,
      lastTickAt: now
    }
    await this.store.saveCharacter(updated)

    const day = logicalDayKey(now, world.settings.dayStartHour)
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: resident.presetId,
      roomId: resident.homeRoomId,
      kind: 'wakeup',
      title: `${resident.displayName}被叫醒了（起床气 ${grumpiness}/3）`,
      content: `${style === 'abrupt' ? '被猛地摇醒' : style === 'chat' ? '被消息吵醒' : '被轻声叫醒'}：${thoughtLabel}。${options.message ? `留言：「${options.message}」` : ''}`,
      summary: `${thoughtLabel}（起床气 ${grumpiness}/3）`,
      day,
      createdAt: now,
      meta: { style, grumpiness }
    })
    this.emitChange('resident:wakeup', presetId)
    return { ok: true, message: `${resident.displayName}${thoughtLabel}`, grumpiness, sleep: nextSleep }
  }

  /** Comfort a groggy resident back to sleep on their own bed. */
  async sendBackToSleep(presetId: string, now = Date.now()): Promise<{ ok: boolean; message: string }> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) return { ok: false, message: '未找到角色' }

    const prevSleep = normalizeSleepInfo(resident.sleep)
    const block = this.activeBlockOf(presetId, now)
    const naturalWakeAt = prevSleep.naturalWakeAt ?? block?.until ?? now + 4 * 3_600_000
    const bed = [...this.store.objects.values()].find(
      (o) =>
        o.roomId === resident.homeRoomId && (o.icon === 'bed' || o.affordances.some((a) => a.activityKind === 'sleep'))
    )
    const nextSleep: ResidentSleepInfo = {
      state: 'asleep',
      asleepSince: prevSleep.asleepSince ?? now,
      naturalWakeAt,
      grumpiness: 0,
      disturbedCount: prevSleep.disturbedCount
    }
    const needs = applyNeedEffects(resident.needs, { comfort: 10, mood: 6 }, 15)
    const updated: WorldCharacter = {
      ...resident,
      currentRoomId: resident.homeRoomId,
      currentObjectId: bed?.id,
      activity: '继续睡觉',
      activityDetail: '拉好被子翻了个身，重新睡了过去。',
      activityKind: 'sleep',
      activityStartedAt: now,
      activityUntil: naturalWakeAt,
      needs,
      sleep: nextSleep,
      mood: deriveMoodLabel(needs, resident.thoughts, now, nextSleep),
      lastTickAt: now
    }
    await this.store.saveCharacter(updated)
    const day = logicalDayKey(now, world.settings.dayStartHour)
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: resident.presetId,
      roomId: resident.homeRoomId,
      objectId: bed?.id,
      kind: 'activity',
      title: `${resident.displayName} · 安心睡回去了`,
      content: `${resident.displayName}裹紧被子重新睡着了。`,
      summary: '裹紧被子重新睡着了',
      day,
      createdAt: now
    })
    this.emitChange('resident:sleep', presetId)
    return { ok: true, message: `${resident.displayName}盖好被子又睡着了` }
  }

  /** Place a takeout/food delivery order for a resident (from WebUI or chat tool). */
  async orderDelivery(input: {
    presetId: string
    dish: string
    shop?: string
    note?: string
    etaMin?: number
    orderedBy?: 'resident' | 'user'
    wakeIfAsleep?: boolean
    now?: number
  }): Promise<{ ok: boolean; message: string; order?: WorldDeliveryOrder }> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(input.presetId)
    if (!world || !resident) return { ok: false, message: '未找到角色' }
    if (resident.activeDelivery && resident.activeDelivery.status !== 'completed') {
      return { ok: false, message: `当前已有进行中的外卖「${resident.activeDelivery.dish}」` }
    }

    const now = input.now ?? Date.now()
    const dish = input.dish.trim().slice(0, 32)
    if (!dish) return { ok: false, message: '请填写外卖菜品名称' }
    const etaMin = Math.max(5, Math.min(60, Math.round(input.etaMin ?? 22)))
    const orderedBy = input.orderedBy ?? 'user'

    const order: WorldDeliveryOrder = {
      id: `ord_${randomUUID().slice(0, 6)}`,
      dish,
      shop: input.shop?.trim() || undefined,
      note: input.note?.trim() || undefined,
      orderedBy,
      status: 'ordered',
      orderedAt: now,
      arrivesAt: now + etaMin * 60_000,
      hungerRestore: 52
    }

    const sleep = normalizeSleepInfo(resident.sleep)
    const shouldWake = input.wakeIfAsleep === true && sleep.state === 'asleep'
    if (shouldWake) {
      await this.wakeUpResident(resident.presetId, {
        style: 'gentle',
        message: `给你点了「${dish}」外卖！`,
        now
      })
    }

    const latest = this.store.characters.get(resident.presetId) ?? resident
    const thoughts = upsertThought(
      latest.thoughts,
      {
        id: `th_${randomUUID().slice(0, 6)}`,
        category: 'food',
        label: orderedBy === 'user' ? `你给我点了「${dish}」，好期待` : `点了「${dish}」等骑手送达`,
        valence: orderedBy === 'user' ? 12 : 7,
        createdAt: now,
        expiresAt: now + 4 * 3_600_000,
        source: 'delivery'
      },
      now
    )
    const updated: WorldCharacter = {
      ...latest,
      activeDelivery: order,
      thoughts,
      mood: deriveMoodLabel(latest.needs, thoughts, now, latest.sleep)
    }
    await this.store.saveCharacter(updated)

    const day = logicalDayKey(now, world.settings.dayStartHour)
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: resident.presetId,
      roomId: latest.currentRoomId,
      kind: 'delivery',
      title: `${orderedBy === 'user' ? '投喂外卖' : '点了外卖'}：${dish}`,
      content: `${orderedBy === 'user' ? '你' : resident.displayName}点了份「${dish}」${order.shop ? `（${order.shop}）` : ''}，预计 ${etaMin} 分钟送到门口${order.note ? `。留言：${order.note}` : ''}。`,
      summary: `${orderedBy === 'user' ? '收到你点的' : '点了'}外卖「${dish}」（约 ${etaMin} 分钟达）`,
      day,
      createdAt: now
    })
    this.emitChange('delivery:ordered', resident.presetId)
    return {
      ok: true,
      message: `已下单「${dish}」，预计 ${etaMin} 分钟送到门口${sleep.state === 'asleep' && !shouldWake ? '（TA 正在睡觉，送到后先放门口）' : ''}`,
      order
    }
  }

  /** Reroll the resident's current awake activity immediately ("换件事做"). */
  async rerollActivity(
    presetId: string,
    now = Date.now()
  ): Promise<{ ok: boolean; message: string; resident?: WorldCharacter }> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) return { ok: false, message: '未找到角色' }
    if (normalizeSleepInfo(resident.sleep).state === 'asleep') {
      return { ok: false, message: `${resident.displayName}正在熟睡中，睡着就别折腾家具啦，先叫醒再说` }
    }
    const updated = await this.simulator.stepSingleResident(world, resident, now, {
      forceStep: true,
      excludeCurrentAffordance: true
    })
    this.emitChange('resident:reroll', presetId)
    return { ok: true, message: `${updated.displayName}换了件事：${updated.activity}`, resident: updated }
  }

  async regenerateSchedule(presetId: string, forceLlm = true, now = Date.now()): Promise<WorldScheduleRecord> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) throw new Error(`Unknown resident "${presetId}"`)
    const record = await this.schedules.ensureToday(world, resident, now, forceLlm)
    // Immediately reconcile resident live activity & sleep lock with the newly generated schedule
    await this.simulator.stepSingleResident(world, this.store.characters.get(presetId) ?? resident, now, {
      forceStep: true
    })
    this.emitChange('schedule:regenerated', presetId)
    return record
  }

  async regenerateScheduleBlock(presetId: string, blockIndex: number, forceLlm = true, now = Date.now()) {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) return { ok: false, message: '未找到角色' }
    const res = await this.schedules.regenerateBlock(world, resident, blockIndex, { forceLlm, now })
    if (res.ok) {
      await this.simulator.stepSingleResident(world, this.store.characters.get(presetId) ?? resident, now)
      this.emitChange('schedule:block-regenerated', presetId)
    }
    return res
  }

  async updateScheduleBlock(
    presetId: string,
    blockIndex: number,
    patch: { activity?: string; kind?: WorldCharacter['activityKind']; mood?: string; detail?: string },
    now = Date.now()
  ) {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) return { ok: false, message: '未找到角色' }
    const res = await this.schedules.updateBlock(world, resident, blockIndex, patch, now)
    if (res.ok) {
      await this.simulator.stepSingleResident(world, resident, now)
      this.emitChange('schedule:block-updated', presetId)
    }
    return res
  }

  async applyPlan(
    presetId: string,
    input: { at: string; activity: string; kind?: WorldCharacter['activityKind']; mood?: string; source: string },
    now = Date.now()
  ) {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) return { ok: false, message: `未找到居民 ${presetId}` }
    const result = await this.schedules.applyPlan(world, resident, input, now)
    if (result.ok) {
      await this.simulator.stepSingleResident(world, this.store.characters.get(presetId) ?? resident, now)
      this.emitChange('plan:updated', presetId)
    }
    return result
  }

  async triggerAutonomous(
    presetId: string,
    options: { now?: number; customActionId?: string } = {}
  ): Promise<AutonomousRunResult> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) return { ran: false, action: 'idle', reason: 'not-found' }
    const preset = this.listPresets().find((p) => p.id === presetId)
    const result = await this.autonomous.runForResident(world, resident, {
      now: options.now ?? Date.now(),
      force: true,
      presetPersona: preset?.persona,
      customActionId: options.customActionId
    })
    if (result.ran) this.emitChange('autonomous:ran', presetId)
    return result
  }

  // ── Rooms, Objects, Drivers, Items & Gifts ────────────────────────────────

  async upsertRoom(room: Partial<WorldRoom> & { name: string }): Promise<WorldRoom> {
    await this.store.load()
    const world = this.store.world
    if (!world) throw new Error('World not initialized')
    const existing = room.id ? this.store.rooms.get(room.id) : undefined
    const record: WorldRoom = {
      id: existing?.id ?? room.id ?? `room_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      name: room.name.trim(),
      kind: room.kind ?? existing?.kind ?? 'custom',
      description: room.description ?? existing?.description ?? '',
      ownerPresetId: room.ownerPresetId ?? existing?.ownerPresetId,
      theme: room.theme ?? existing?.theme ?? 'warm-wood',
      tags: room.tags ?? existing?.tags ?? ['cozy'],
      connectedRoomIds: room.connectedRoomIds ?? existing?.connectedRoomIds ?? [],
      layout: room.layout ?? existing?.layout ?? { x: 10, y: 10, w: 30, h: 35 },
      ambience: room.ambience ?? existing?.ambience ?? { lighting: 'warm' }
    }
    await this.store.saveRoom(record)
    this.emitChange('room:upserted')
    return record
  }

  /** Non-destructively regenerate one room's theme/description and reset default furnishings while preserving user gifts & schedules. */
  async regenerateRoom(roomId: string, now = Date.now()): Promise<{ ok: boolean; message: string; room?: WorldRoom }> {
    await this.store.load()
    const world = this.store.world
    const room = this.store.rooms.get(roomId)
    if (!world || !room) return { ok: false, message: '房间不存在' }

    const owner = room.ownerPresetId ? this.store.characters.get(room.ownerPresetId) : undefined
    const preset = room.ownerPresetId ? this.listPresets().find((p) => p.id === room.ownerPresetId) : undefined
    const themes = ['cozy-amber', 'mist-blue', 'sage-tea', 'warm-wood', 'cafe-cream']
    const nextTheme = themes[(themes.indexOf(room.theme) + 1) % themes.length]!
    const interests = preset?.interests ?? owner?.personaProfile.interests ?? []
    const updatedRoom: WorldRoom = {
      ...room,
      theme: nextTheme,
      description: owner
        ? `${owner.displayName}重新布置后的专属空间，融入了${interests.slice(0, 3).join('、') || '舒适日常'}元素。`
        : `重新整理后的「${room.name}」，更清爽明亮。`
    }
    await this.store.saveRoom(updatedRoom)

    const roomObjs = [...this.store.objects.values()].filter((o) => o.roomId === room.id)
    const missingPhone = room.kind === 'bedroom' && !roomObjs.some((o) => o.pluginKind === 'phone')
    const furnished = missingPhone ? [...roomObjs, instantiateObject(world.id, room.id, 'phone')] : roomObjs
    for (const obj of arrangeObjects(`${room.id}:${now}`, furnished)) await this.store.saveObject(obj)

    const day = logicalDayKey(now, world.settings.dayStartHour)
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: owner?.presetId ?? this.residents()[0]?.presetId ?? 'world',
      roomId: room.id,
      kind: 'activity',
      title: `重新布置了「${room.name}」`,
      content: updatedRoom.description,
      summary: `重新布置了${room.name}`,
      day,
      createdAt: now
    })
    this.emitChange('room:regenerated', owner?.presetId)
    return { ok: true, message: `已重新布置「${room.name}」`, room: updatedRoom }
  }

  async addObject(input: {
    roomId: string
    specKey: string
    name?: string
    description?: string
    binding?: WorldObjectBinding
  }): Promise<WorldObject> {
    await this.store.load()
    const world = this.store.world
    if (!world) throw new Error('World not initialized')
    const created = instantiateObject(world.id, input.roomId, input.specKey, {
      name: input.name,
      description: input.description,
      binding: input.binding
    })
    const roomObjs = [...this.store.objects.values()].filter((o) => o.roomId === input.roomId)
    const arranged = arrangeObjects(input.roomId, [...roomObjs, created])
    for (const obj of arranged) await this.store.saveObject(obj)
    this.emitChange('object:added')
    return arranged.at(-1)!
  }

  async configureObject(
    objectId: string,
    patch: {
      name?: string
      description?: string
      binding?: WorldObjectBinding
    }
  ): Promise<WorldObject> {
    await this.store.load()
    const existing = this.store.objects.get(objectId)
    if (!existing) throw new Error(`Unknown object "${objectId}"`)
    const updated: WorldObject = {
      ...existing,
      name: patch.name?.trim() || existing.name,
      description: patch.description !== undefined ? patch.description.trim() : existing.description,
      binding: patch.binding !== undefined ? patch.binding : existing.binding
    }
    await this.store.saveObject(updated)
    this.emitChange('object:configured')
    return updated
  }

  async deleteObject(objectId: string): Promise<void> {
    await this.store.load()
    await this.store.deleteObject(objectId)
    for (const presetId of this.store.occupantsOf(objectId)) {
      await this.store.saveCharacter({ ...this.store.characters.get(presetId)!, currentObjectId: undefined })
    }
    this.emitChange('object:deleted')
  }

  async clearObjectBadge(objectId: string): Promise<void> {
    const obj = this.store.objects.get(objectId)
    if (!obj || obj.badgeCount === 0) return
    await this.store.saveObject({ ...obj, badgeCount: 0 })
    this.emitChange('object:badge-cleared')
  }

  /** Inspect a specific object's live state via its bound driver (real device / tool / simulator / rule). */
  async inspectObject(presetId: string, objectId: string, now = Date.now()): Promise<ObjectObservation> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId) ?? this.residents()[0]
    const obj = this.store.objects.get(objectId)
    const room = obj ? this.store.rooms.get(obj.roomId) : undefined
    if (!world || !resident || !obj || !room) {
      return {
        ok: false,
        usedMode: 'rule',
        driverLabel: '不可用',
        summary: '对象不存在',
        observation: '找不到对应的房间或物件。'
      }
    }
    const obs = await this.drivers.inspectObject({ world, room, object: obj, resident, now })
    const latest = this.store.objects.get(objectId)
    if (obs.statePatch && latest) {
      await this.store.saveObject({ ...latest, state: { ...latest.state, ...obs.statePatch } })
    }
    return obs
  }

  async interactWithObject(input: {
    presetId: string
    roomId: string
    objectId?: string
    note?: string
    forceWake?: boolean
    allowWhileGroggy?: boolean
  }): Promise<{
    ok: boolean
    blockedBySleep?: boolean
    message: string
    observation?: string
    usedMode?: ObjectDriverMode
    driverLabel?: string
    state?: Record<string, string | number | boolean>
  }> {
    await this.store.load()
    const world = this.store.world
    let resident = this.store.characters.get(input.presetId)
    const room = this.store.rooms.get(input.roomId)
    if (!world || !resident || !room) return { ok: false, message: '房间或角色不存在' }

    const now = Date.now()
    const obj = input.objectId ? this.store.objects.get(input.objectId) : undefined
    const sleep = normalizeSleepInfo(resident.sleep)
    const isOwnBed = obj && obj.roomId === resident.homeRoomId && obj.icon === 'bed'

    // HARD SLEEP GUARD: never teleport a sleeping character onto furniture unless explicitly woken
    if (sleep.state === 'asleep' && !isOwnBed) {
      if (!input.forceWake) {
        return {
          ok: false,
          blockedBySleep: true,
          message: `${resident.displayName}正在熟睡中，睡觉时不会跑去用${obj?.name ?? '其他家具'}。请先叫醒 TA！`
        }
      }
      await this.wakeUpResident(resident.presetId, { style: 'gentle', now })
      resident = this.store.characters.get(input.presetId) ?? resident
    }

    if (obj) {
      const obs = await this.drivers.interactObject({
        world,
        room,
        object: obj,
        resident,
        now,
        action: input.note?.trim()
      })
      if (!obs.ok) {
        return {
          ok: false,
          message: obs.observation,
          observation: obs.observation,
          usedMode: obs.usedMode,
          driverLabel: obs.driverLabel
        }
      }

      // The driver may have waited on a model or device; apply the result to the latest rows.
      resident = this.store.characters.get(input.presetId) ?? resident
      const latestObj = this.store.objects.get(obj.id) ?? obj
      const nextState = obs.statePatch ? { ...latestObj.state, ...obs.statePatch } : latestObj.state
      await this.store.saveObject({
        ...latestObj,
        state: nextState,
        lastUsedAt: now,
        lastUsedBy: resident.presetId,
        badgeCount: 0
      })

      let needs = applyNeedEffects(resident.needs, obs.needDelta ?? { mood: 6, comfort: 5 }, 20)
      let thoughts = resident.thoughts
      if (obs.thought) {
        thoughts = upsertThought(
          thoughts,
          {
            id: `th_${randomUUID().slice(0, 6)}`,
            category: obs.thought.category,
            label: obs.thought.label,
            valence: obs.thought.valence,
            createdAt: now,
            expiresAt: now + 8 * 3_600_000,
            source: `object:${obj.id}`
          },
          now
        )
      }
      const pendingShares = obs.shareSummary
        ? appendPendingShare(resident.pendingShares, {
            id: `share_${randomUUID().slice(0, 6)}`,
            summary: obs.shareSummary,
            salience: 0.45,
            createdAt: now
          })
        : resident.pendingShares

      if (obs.createdItem) {
        await this.store.saveItem({
          ...obs.createdItem,
          id: `item_${randomUUID().slice(0, 8)}`,
          worldId: world.id,
          createdAt: now
        })
      }

      const activity = input.note?.trim() || obs.summary || `使用${obj.name}`
      const latestSleep = normalizeSleepInfo(resident.sleep)
      const updated: WorldCharacter = {
        ...resident,
        currentRoomId: room.id,
        currentObjectId: obj.id,
        activity: activity.slice(0, 24),
        activityDetail: obs.observation.slice(0, 220),
        activityKind: latestSleep.state === 'asleep' ? 'sleep' : 'free',
        activityStartedAt: now,
        activityUntil: now + 30 * 60_000,
        needs,
        thoughts,
        pendingShares,
        mood: deriveMoodLabel(needs, thoughts, now, latestSleep),
        lastTickAt: now
      }
      await this.store.saveCharacter(updated)

      const day = logicalDayKey(now, world.settings.dayStartHour)
      await this.store.appendEvent({
        id: `evt_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        presetId: resident.presetId,
        roomId: room.id,
        objectId: obj.id,
        kind: obj.pluginKind === 'computer' ? 'search' : 'activity',
        title: `${resident.displayName} · ${obs.summary.slice(0, 22)}`,
        content: obs.observation,
        summary: obs.summary,
        day,
        createdAt: now,
        meta: { mode: obs.usedMode, driver: obs.driverLabel }
      })
      this.emitChange('object:interact', resident.presetId)
      return {
        ok: true,
        message: obs.observation,
        observation: obs.observation,
        usedMode: obs.usedMode,
        driverLabel: obs.driverLabel,
        state: nextState
      }
    }

    // Room-only move without specific object
    const activity = input.note?.trim() || `在${room.name}闲逛`
    const needs = applyNeedEffects(resident.needs, { mood: 6, comfort: 6 }, 15)
    const updated: WorldCharacter = {
      ...resident,
      currentRoomId: room.id,
      currentObjectId: undefined,
      activity: activity.slice(0, 24),
      activityDetail: `${resident.displayName}来到${room.name}。`,
      activityKind: 'free',
      activityStartedAt: now,
      activityUntil: now + 25 * 60_000,
      needs,
      mood: deriveMoodLabel(needs, resident.thoughts, now, resident.sleep),
      lastTickAt: now
    }
    await this.store.saveCharacter(updated)
    this.emitChange('object:interact', resident.presetId)
    return { ok: true, message: `${resident.displayName}来到${room.name}` }
  }

  /** Travel-Frog style gift / item placement: boosts matching affordances & discovery weights and adds a warm thought. */
  async giftItem(input: {
    presetId: string
    name: string
    description?: string
    roomId?: string
    objectId?: string
    giftedBy?: string
    tags?: readonly string[]
    lureWeights?: Record<string, number>
  }): Promise<WorldItem> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(input.presetId)
    if (!world || !resident) throw new Error(`Unknown resident "${input.presetId}"`)
    const now = Date.now()
    const tags = input.tags?.length ? [...input.tags] : ['gift', 'cozy']
    const lureWeights =
      input.lureWeights && Object.keys(input.lureWeights).length > 0
        ? input.lureWeights
        : Object.fromEntries(tags.map((tag) => [tag.toLowerCase(), 1.4]))

    const item: WorldItem = {
      id: `item_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      ownerPresetId: resident.presetId,
      roomId: input.roomId ?? resident.homeRoomId,
      objectId: input.objectId,
      name: input.name.trim(),
      kind: 'gift',
      description: input.description?.trim() || '一份贴心放在房间里的小礼物。',
      tags,
      lureWeights,
      giftedBy: input.giftedBy ?? 'user',
      createdAt: now
    }
    await this.store.saveItem(item)

    const needs = applyNeedEffects(resident.needs, { mood: 14, comfort: 10 }, 30)
    const thoughts = upsertThought(
      resident.thoughts,
      {
        id: `th_${randomUUID().slice(0, 6)}`,
        category: 'gift',
        label: `收到了「${item.name}」很开心`,
        valence: 14,
        createdAt: now,
        expiresAt: now + 16 * 3_600_000,
        source: item.giftedBy
      },
      now
    )
    await this.store.saveCharacter({
      ...resident,
      needs,
      thoughts,
      mood: deriveMoodLabel(needs, thoughts, now, resident.sleep)
    })

    const day = logicalDayKey(now, world.settings.dayStartHour)
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: resident.presetId,
      roomId: item.roomId,
      objectId: item.objectId,
      kind: 'gift',
      title: `收到礼物：${item.name}`,
      content: `${item.giftedBy === 'user' ? '你' : item.giftedBy}把「${item.name}」放进了${resident.displayName}的房间：${item.description}`,
      summary: `收到了礼物「${item.name}」`,
      day,
      createdAt: now
    })
    this.emitChange('item:gifted', resident.presetId)
    return item
  }

  async deleteItem(itemId: string): Promise<void> {
    await this.store.deleteItem(itemId)
    this.emitChange('item:deleted')
  }

  async recordChatInteraction(presetId: string, now: number, sharedIds: readonly string[]): Promise<void> {
    const resident = this.store.characters.get(presetId)
    if (!resident) return
    const sharedSet = new Set(sharedIds)
    const pendingShares = resident.pendingShares.map((share) =>
      sharedSet.has(share.id) && !share.sharedAt ? { ...share, sharedAt: now } : share
    )
    const needs = applyNeedEffects(resident.needs, { social: 10, mood: 5 }, 15)
    let sleep = normalizeSleepInfo(resident.sleep)
    // Keep active groggy conversation alive for a short rolling grace window
    if (sleep.state === 'groggy' && sleep.awakeUntil) {
      const graceMin = Math.max(5, this.store.world?.settings.wakeGraceMinutes ?? 15)
      sleep = { ...sleep, awakeUntil: Math.max(sleep.awakeUntil, now + Math.round(graceMin * 0.6) * 60_000) }
    }
    await this.store.saveCharacter({
      ...resident,
      lastChatAt: now,
      needs,
      sleep,
      mood: deriveMoodLabel(needs, resident.thoughts, now, sleep),
      pendingShares
    })
  }

  registerObjectAdapter(adapter: WorldObjectAdapter): Disposable {
    return this.spatial.registerAdapter(adapter)
  }

  listObjectAdapters(): readonly WorldObjectAdapter[] {
    return this.spatial.listAdapters()
  }

  /** Register an external real-device / `computer_use` / IoT driver via Cordis lifecycle. */
  registerObjectDriver(driver: WorldObjectDriver): Disposable {
    const disposer = this.drivers.register(driver)
    this.emitChange('drivers:changed')
    return () => {
      disposer()
      this.emitChange('drivers:changed')
    }
  }

  private emitChange(reason: string, presetId?: string): void {
    const worldId = this.store.world?.id ?? ''
    const payload: WorldChangeEvent = presetId ? { worldId, reason, presetId } : { worldId, reason }
    this.ctx.emit('chatluna-world/change', payload)
  }
}

export type {} from 'chatluna/namespace'

declare module 'cordis' {
  interface Context {
    'chatluna:character_world': CharacterWorldService
  }
  interface Events {
    'chatluna-world/change'(payload: WorldChangeEvent): void
  }
}
