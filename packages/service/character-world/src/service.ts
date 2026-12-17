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
import { mountCharacterWorldIntegration } from './engine'
import { applyNeedEffects, deriveMoodLabel, logicalDayKey, timeOfDayOf, upsertThought } from './needs'
import { instantiateObject } from './objects'
import { ScheduleManager } from './schedule'
import { WorldSimulator } from './simulator'
import { SpatialObserver } from './spatial'
import {
  type CharacterWorldServiceConfig,
  DEFAULT_WORLD_SETTINGS,
  type PresetSummary,
  type WorldChangeEvent,
  type WorldCharacter,
  type WorldDraft,
  type WorldEvent,
  type WorldItem,
  type WorldObject,
  type WorldObjectAdapter,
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
  private readonly autonomous: AutonomousHeartbeat
  private readonly spatial: SpatialObserver
  private readonly drafts = new Map<string, WorldDraft>()
  private readonly serviceConfig: CharacterWorldServiceConfig

  constructor(ctx: Context, config: CharacterWorldServiceConfig) {
    super(ctx, 'chatluna_character_world')
    this.serviceConfig = config
    this.store = new WorldStore(ctx)
    this.schedules = new ScheduleManager(ctx, this.store)
    this.simulator = new WorldSimulator(ctx, this.store, this.schedules)
    this.autonomous = new AutonomousHeartbeat(ctx, this.store)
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
        if (stopped || !this.store.world) return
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

  snapshot(now = Date.now()): WorldSnapshot {
    return {
      world: this.store.world,
      rooms: [...this.store.rooms.values()],
      objects: [...this.store.objects.values()],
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
        if (options.presetId && evt.presetId !== options.presetId && evt.partnerPresetId !== options.presetId) return false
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
    await this.store.load()
    const worldRecord: WorldRecord = {
      id: draft.id,
      name: draft.name.trim() || '角色世界',
      description: draft.description.trim(),
      template: draft.template,
      weather: 'sunny',
      weatherUpdatedAt: now,
      settings: { ...DEFAULT_WORLD_SETTINGS, ...draft.settings },
      createdAt: now,
      updatedAt: now
    }
    await this.store.replaceAll({
      world: worldRecord,
      rooms: draft.rooms,
      objects: draft.objects,
      characters: draft.residents,
      items: draft.items,
      relations: draft.relations
    })
    this.drafts.delete(draft.id)

    for (const resident of draft.residents) {
      await this.schedules.ensureToday(worldRecord, resident, now)
    }
    this.emitChange('world:committed')
    return this.snapshot(now)
  }

  async updateSettings(patch: Partial<WorldSettings>): Promise<WorldRecord> {
    await this.store.load()
    const world = this.store.world
    if (!world) throw new Error('Character world has not been initialized yet.')
    const updated: WorldRecord = {
      ...world,
      settings: { ...world.settings, ...patch },
      updatedAt: Date.now()
    }
    await this.store.saveWorld(updated)
    this.emitChange('world:settings')
    return updated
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

    // Connect hub room to new resident room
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
    return built.character
  }

  // ── Simulation Ticks, Schedules & Autonomous Heartbeats ───────────────────

  async tick(now = Date.now(), options: { allowAutonomous?: boolean; allowSocialLlm?: boolean } = {}): Promise<WorldSnapshot> {
    await this.store.load()
    const world = this.store.world
    if (!world) return this.snapshot(now)

    await this.simulator.tickWorld(now, { allowSocialLlm: options.allowSocialLlm ?? true })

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

  async regenerateSchedule(presetId: string, forceLlm = true, now = Date.now()): Promise<WorldScheduleRecord> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) throw new Error(`Unknown resident "${presetId}"`)
    const record = await this.schedules.ensureToday(world, resident, now, forceLlm)
    this.emitChange('schedule:regenerated', presetId)
    return record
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
    if (result.ok) this.emitChange('plan:updated', presetId)
    return result
  }

  async triggerAutonomous(presetId: string, now = Date.now()): Promise<AutonomousRunResult> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(presetId)
    if (!world || !resident) return { ran: false, action: 'idle', reason: 'not-found' }
    const preset = this.listPresets().find((p) => p.id === presetId)
    const result = await this.autonomous.runForResident(world, resident, {
      now,
      force: true,
      presetPersona: preset?.persona
    })
    if (result.ran) this.emitChange('autonomous:ran', presetId)
    return result
  }

  // ── Rooms, Objects, Items & Gifts ─────────────────────────────────────────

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

  async addObject(input: {
    roomId: string
    specKey: string
    name?: string
    description?: string
    pos?: { x: number; y: number }
  }): Promise<WorldObject> {
    await this.store.load()
    const world = this.store.world
    if (!world) throw new Error('World not initialized')
    const obj = instantiateObject(world.id, input.roomId, input.specKey, {
      name: input.name,
      description: input.description,
      pos: input.pos
    })
    await this.store.saveObject(obj)
    this.emitChange('object:added')
    return obj
  }

  async clearObjectBadge(objectId: string): Promise<void> {
    const obj = this.store.objects.get(objectId)
    if (!obj || obj.badgeCount === 0) return
    await this.store.saveObject({ ...obj, badgeCount: 0 })
    this.emitChange('object:badge-cleared')
  }

  async interactWithObject(input: {
    presetId: string
    roomId: string
    objectId?: string
    note?: string
  }): Promise<{ ok: boolean; message: string }> {
    await this.store.load()
    const world = this.store.world
    const resident = this.store.characters.get(input.presetId)
    const room = this.store.rooms.get(input.roomId)
    if (!world || !resident || !room) return { ok: false, message: '房间或角色不存在' }

    const now = Date.now()
    const obj = input.objectId ? this.store.objects.get(input.objectId) : undefined
    const activity = input.note?.trim() || (obj ? `使用${obj.name}` : `在${room.name}闲逛`)
    const needs = applyNeedEffects(resident.needs, { mood: 8, comfort: 8 }, 20)
    const updated: WorldCharacter = {
      ...resident,
      currentRoomId: room.id,
      currentObjectId: obj?.id,
      activity: activity.slice(0, 24),
      activityDetail: input.note?.trim() || `${resident.displayName}来到${room.name}${obj ? `使用${obj.name}` : ''}`,
      activityKind: 'free',
      activityStartedAt: now,
      activityUntil: now + 30 * 60_000,
      needs,
      mood: deriveMoodLabel(needs, resident.thoughts, now),
      lastTickAt: now
    }
    await this.store.saveCharacter(updated)
    if (obj) {
      await this.store.saveObject({ ...obj, lastUsedAt: now, lastUsedBy: resident.presetId, badgeCount: 0 })
    }
    const day = logicalDayKey(now, world.settings.dayStartHour)
    await this.store.appendEvent({
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId: resident.presetId,
      roomId: room.id,
      objectId: obj?.id,
      kind: 'activity',
      title: `${resident.displayName} · ${activity.slice(0, 20)}`,
      content: updated.activityDetail ?? activity,
      summary: `在${room.name}${activity}`,
      day,
      createdAt: now
    })
    this.emitChange('object:interact', resident.presetId)
    return { ok: true, message: `${resident.displayName}已在${room.name}${activity}` }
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
      mood: deriveMoodLabel(needs, thoughts, now)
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
    const needs = applyNeedEffects(resident.needs, { social: 12, mood: 6 }, 15)
    await this.store.saveCharacter({
      ...resident,
      lastChatAt: now,
      needs,
      mood: deriveMoodLabel(needs, resident.thoughts, now),
      pendingShares
    })
  }

  registerObjectAdapter(adapter: WorldObjectAdapter): Disposable {
    return this.spatial.registerAdapter(adapter)
  }

  listObjectAdapters(): readonly WorldObjectAdapter[] {
    return this.spatial.listAdapters()
  }

  private emitChange(reason: string, presetId?: string): void {
    const worldId = this.store.world?.id ?? ''
    const payload: WorldChangeEvent = presetId ? { worldId, reason, presetId } : { worldId, reason }
    this.ctx.emit('chatluna-world/change', payload)
  }
}

declare module 'cordis' {
  interface Context {
    chatluna_character_world: CharacterWorldService
  }
  interface Events<C = any> {
    'chatluna-world/change'(payload: WorldChangeEvent): void
  }
}
