import {
  addDaysToKey,
  buildCalendarMonthView,
  builtinHolidayEntriesForWorld,
  diffDaysBetween,
  isValidCalendarKind,
  isValidRecurrence,
  listOccurrencesInRange,
  normalizeCalendarDate,
  parseDayKey
} from './calendar'
import { exploreChannelsForResident, isResidentMuted, listChannelSummaries } from './groups'
import { advanceStoryThread, dayContextFor, synthesizeDream } from './novelty'
import type {
  CalendarOccurrence,
  ChannelExplorationSummary,
  WorldCalendarEntry,
  WorldStoryThread,
  WorldTimelineFilter
} from './types'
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
  upsertThought,
  weatherLabelFor
} from './needs'
import { arrangeObjects, instantiateObject } from './objects'
import { activePhases, describePhase, lifeOf, MAX_PHASES, MAX_WARDROBE, wearing } from './life'
import { activeIncident, householdOf } from './household'
import {
  coinsOf,
  knownSkills,
  MAX_PROMISES,
  MAX_WISH_PRICE,
  openPromises,
  promisesDue,
  rememberContact,
  spend,
  TAKEOUT_COST
} from './personal'
import { appendPendingShare } from './recall'
import { type PlanInput, ScheduleManager } from './schedule'
import { WorldSimulator } from './simulator'
import { SpatialObserver } from './spatial'
import { fetchLocationWeather } from './weather'
import {
  type CharacterWorldServiceConfig,
  DEFAULT_WORLD_SETTINGS,
  type ObjectDriverMode,
  type ObjectObservation,
  type PresetSummary,
  type ResidentLife,
  type ResidentLifeContext,
  type ResidentSleepInfo,
  type WakeUpStyle,
  type WorldChangeEvent,
  type WorldCharacter,
  type WorldDeliveryOrder,
  type WorldDraft,
  type WorldEvent,
  type WorldHousehold,
  type WorldItem,
  type WorldLifePhase,
  type WorldNote,
  type WorldObject,
  type WorldObjectAdapter,
  type WorldObjectBinding,
  type WorldObjectDriver,
  type WorldPromise,
  type WorldRecord,
  type WorldRoom,
  type WorldScheduleRecord,
  type WorldSettings,
  type WorldSnapshot,
  type WorldWish
} from './types'

export default class CharacterWorldService extends Service {
  private readonly store: WorldStore
  private readonly schedules: ScheduleManager
  private readonly simulator: WorldSimulator
  private readonly drivers: ObjectDriverRegistry
  private readonly autonomous: AutonomousHeartbeat
  private readonly spatial: SpatialObserver
  private channelCache: ChannelExplorationSummary[] = []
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
      timeOfDay: timeOfDayOf(now),
      calendar: this.calendarEntries(),
      upcomingCalendar: this.upcomingCalendar(undefined, now),
      dayContext: this.store.world
        ? dayContextFor(this.store.world, now, this.upcomingCalendar(undefined, now))
        : undefined,
      channels: [...this.channelCache],
      heartbeatLog: [...this.store.heartbeatLog],
      analytics: this.store.world ? this.analytics(now) : undefined
    }
  }

  timeline(options: WorldTimelineFilter = {}): readonly WorldEvent[] {
    return this.store.queryEvents(options)
  }

  calendarEntries(presetId?: string): WorldCalendarEntry[] {
    const world = this.store.world
    if (!world) return []
    return [...builtinHolidayEntriesForWorld(world.id), ...this.store.calendarEntries.values()].filter(
      (entry) => !presetId || !entry.presetId || entry.presetId === presetId
    )
  }

  upcomingCalendar(presetId?: string, now = Date.now(), days?: number): CalendarOccurrence[] {
    const world = this.store.world
    if (!world) return []
    const day = logicalDayKey(now, world.settings.dayStartHour)
    return listOccurrencesInRange({
      worldId: world.id,
      entries: [...this.store.calendarEntries.values()],
      schedules: [...this.store.schedules.values()],
      todayKey: day,
      fromDay: day,
      toDay: addDaysToKey(day, Math.max(0, Math.min(90, days ?? world.settings.calendarLeadDays ?? 5))),
      presetId
    })
  }

  async calendarMonth(month?: string, presetId?: string, now = Date.now()) {
    await this.ready()
    const world = this.store.world
    if (!world) throw new Error('World not initialized')
    return buildCalendarMonthView({
      ctx: this.ctx,
      worldId: world.id,
      month,
      presetId,
      now,
      dayStartHour: world.settings.dayStartHour,
      entries: [...this.store.calendarEntries.values()],
      schedules: [...this.store.schedules.values()],
      events: this.store.events,
      leadDays: world.settings.calendarLeadDays
    })
  }

  async upsertCalendar(
    input: Partial<
      Pick<
        WorldCalendarEntry,
        | 'id'
        | 'presetId'
        | 'title'
        | 'description'
        | 'kind'
        | 'date'
        | 'time'
        | 'endTime'
        | 'recurrence'
        | 'tags'
        | 'completed'
      >
    >,
    now = Date.now()
  ): Promise<WorldCalendarEntry> {
    return this.advance(async () => {
      await this.ready()
      const world = this.store.world
      if (!world) throw new Error('World not initialized')
      const existing = input.id ? this.store.calendarEntries.get(input.id) : undefined
      if (input.id && !existing) throw new Error('Calendar entry does not exist or is built in')
      const title = (input.title ?? existing?.title ?? '').trim().slice(0, 160)
      const kind = input.kind ?? existing?.kind ?? 'reminder'
      const recurrence = input.recurrence ?? existing?.recurrence ?? 'none'
      const date = normalizeCalendarDate(
        input.date ?? existing?.date ?? '',
        logicalDayKey(now, world.settings.dayStartHour)
      )
      const presetId = input.presetId ?? existing?.presetId
      const time = input.time ?? existing?.time
      const endTime = input.endTime ?? existing?.endTime
      if (!title || !isValidCalendarKind(kind) || !isValidRecurrence(recurrence))
        throw new Error('Invalid calendar entry')
      if (presetId && !this.residentOf(presetId)) throw new Error('Unknown resident')
      if (date.length === 5 && recurrence !== 'yearly') throw new Error('MM-DD dates require yearly recurrence')
      if ([time, endTime].some((value) => value !== undefined && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)))
        throw new Error('Invalid calendar time')
      if (kind === 'plan' && (!presetId || !time || !endTime || time === endTime || !parseDayKey(date)))
        throw new Error('Plans require a resident, date and nonzero time range')
      const entry: WorldCalendarEntry = {
        id: existing?.id ?? `cal_${randomUUID().slice(0, 8)}`,
        worldId: world.id,
        presetId,
        title,
        kind,
        date,
        time,
        endTime,
        recurrence,
        description: input.description ?? existing?.description,
        tags: input.tags ?? existing?.tags ?? [],
        source: existing?.source ?? 'user',
        completed: input.completed ?? existing?.completed,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      }
      if (existing?.kind === 'plan') await this.removePendingCalendarPlan(existing)
      await this.store.saveCalendarEntry(entry)
      for (const id of new Set([
        existing?.kind === 'plan' ? existing.presetId : undefined,
        kind === 'plan' ? presetId : undefined
      ])) {
        const resident = id ? this.residentOf(id) : undefined
        if (!resident) continue
        await this.schedules.syncCalendarPlans(world, resident, now)
        await this.simulator.stepSingleResident(world, this.residentOf(resident.presetId)!, now)
      }
      this.emitChange('calendar:upserted', presetId)
      return entry
    })
  }

  private async removePendingCalendarPlan(entry: WorldCalendarEntry): Promise<void> {
    for (const schedule of this.store.schedules.values()) {
      const pending = schedule.pending.filter(
        (plan) =>
          !(
            schedule.presetId === entry.presetId &&
            plan.day === entry.date &&
            plan.start === entry.time &&
            plan.end === entry.endTime &&
            plan.activity === entry.title
          )
      )
      if (pending.length !== schedule.pending.length) await this.store.saveSchedule({ ...schedule, pending })
    }
  }

  async deleteCalendar(entryId: string, now = Date.now()): Promise<void> {
    return this.advance(async () => {
      await this.ready()
      const entry = this.store.calendarEntries.get(entryId)
      if (!entry) throw new Error('Calendar entry does not exist or is built in')
      if (entry.kind === 'plan') await this.removePendingCalendarPlan(entry)
      await this.store.deleteCalendarEntry(entryId)
      const resident = entry.presetId ? this.residentOf(entry.presetId) : undefined
      if (entry.kind === 'plan' && resident && this.store.world) {
        await this.schedules.syncCalendarPlans(this.store.world, resident, now)
        await this.simulator.stepSingleResident(this.store.world, this.residentOf(resident.presetId)!, now)
      }
      this.emitChange('calendar:deleted', entry.presetId)
    })
  }

  async listChannels(presetId?: string): Promise<ChannelExplorationSummary[]> {
    await this.ready()
    const world = this.store.world
    if (!world) return []
    const results = await listChannelSummaries(this.ctx, world, this.residents(), { presetId, redactPrivate: true })
    if (!presetId) this.channelCache = results
    return results
  }

  async exploreGroups(presetId: string, conversationKey?: string, now = Date.now()) {
    return this.advance(async () => {
      await this.ready()
      const world = this.store.world
      const resident = this.residentOf(presetId)
      if (!world || !resident) throw new Error('Unknown resident')
      if (normalizeSleepInfo(resident.sleep).state === 'asleep' || resident.activityKind === 'sleep')
        throw new Error('Resident is sleeping')
      if (!world.settings.allowAutonomousGroupBrowse) throw new Error('Group browsing is disabled')
      const result = await exploreChannelsForResident(this.ctx, world, resident, { conversationKey, now })
      const latest = this.residentOf(presetId) ?? resident
      await this.store.saveCharacter({
        ...latest,
        channelCursors: { ...latest.channelCursors, ...result.updatedCursors }
      })
      if (result.totalUnread)
        await this.appendResidentEvent(presetId, 'group_lurk', '群聊见闻', result.summaryText, now)
      this.emitChange('channels:explored', presetId)
      return result
    })
  }

  analytics(now = Date.now(), windowDays = 7) {
    return this.store.computeAnalytics(
      now,
      this.upcomingCalendar(undefined, now).length,
      Math.max(1, Math.min(30, windowDays))
    )
  }

  heartbeatLog(presetId?: string) {
    return this.store.heartbeatLog.filter((run) => !presetId || run.presetId === presetId)
  }

  async useItem(presetId: string, itemId: string, now = Date.now()) {
    return this.advance(async () => {
      await this.ready()
      const resident = this.residentOf(presetId)
      const item = this.store.items.get(itemId)
      if (!resident || !item || item.ownerPresetId !== presetId) throw new Error('Item is not owned by this resident')
      if (normalizeSleepInfo(resident.sleep).state === 'asleep' || resident.activityKind === 'sleep')
        throw new Error('Resident is sleeping')
      const food = item.tags.some((tag) => ['food', 'snack', 'tea'].includes(tag))
      const needs = applyNeedEffects(
        resident.needs,
        { mood: 10, comfort: 8, ...(food ? { hunger: 25 } : { curiosity: 8 }) },
        30
      )
      await this.store.saveItem({
        ...item,
        meta: { ...item.meta, useCount: Number(item.meta?.['useCount'] ?? 0) + 1, lastUsedAt: now }
      })
      await this.store.saveCharacter({
        ...resident,
        needs,
        mood: deriveMoodLabel(needs, resident.thoughts, now, resident.sleep),
        activity: `${food ? '品尝' : '欣赏'}${item.name}`.slice(0, 24),
        activityKind: 'free',
        activityStartedAt: now,
        activityUntil: now + 15 * 60_000
      })
      await this.appendResidentEvent(
        presetId,
        food ? 'meal' : 'activity',
        `使用了「${item.name}」`,
        item.description,
        now
      )
      this.emitChange('item:used', presetId)
      return { ok: true, message: `使用了「${item.name}」` }
    })
  }

  async transferItem(
    presetId: string,
    recipientPresetId: string,
    itemId: string,
    now = Date.now()
  ): Promise<WorldItem> {
    return this.advance(async () => {
      await this.ready()
      const sender = this.residentOf(presetId)
      const recipient = this.residentOf(recipientPresetId)
      const item = this.store.items.get(itemId)
      if (!sender || !recipient || sender === recipient || !item || item.ownerPresetId !== presetId)
        throw new Error('Invalid gift ownership or recipient')
      if (normalizeSleepInfo(sender.sleep).state === 'asleep' || sender.activityKind === 'sleep')
        throw new Error('Resident is sleeping')
      const gift = {
        ...item,
        ownerPresetId: recipientPresetId,
        roomId: recipient.homeRoomId,
        objectId: undefined,
        giftedBy: sender.displayName
      }
      await this.store.saveItem(gift)
      const needs = applyNeedEffects(recipient.needs, { mood: 12, social: 10 }, 25)
      await this.store.saveCharacter({
        ...recipient,
        needs,
        mood: deriveMoodLabel(needs, recipient.thoughts, now, recipient.sleep)
      })
      await this.appendResidentEvent(
        presetId,
        'gift_exchange',
        `送给${recipient.displayName}「${item.name}」`,
        item.description,
        now,
        recipientPresetId
      )
      // A present is an apology, too.
      const relation = this.store.relations.get(this.store.relationKey(item.worldId, presetId, recipientPresetId))
      const room = this.store.rooms.get(recipient.currentRoomId)
      if (relation?.conflict && room) {
        await this.simulator.makeUp(
          this.store.world!,
          relation,
          this.residentOf(presetId)!,
          this.residentOf(recipientPresetId)!,
          room,
          now
        )
      }
      this.emitChange('item:transferred', presetId)
      return gift
    })
  }

  async moveResident(presetId: string, roomId: string, note?: string) {
    return this.interactWithObject({ presetId, roomId, note })
  }

  threads(presetId: string): readonly WorldStoryThread[] {
    return this.residentOf(presetId)?.storyThreads ?? []
  }

  async upsertThread(
    presetId: string,
    input: Partial<Pick<WorldStoryThread, 'id' | 'title' | 'kind' | 'status' | 'progress' | 'lastStepNote'>>,
    now = Date.now()
  ): Promise<WorldStoryThread> {
    return this.advance(async () => {
      await this.ready()
      const resident = this.residentOf(presetId)
      if (!resident) throw new Error('Unknown resident')
      const threads = resident.storyThreads ?? []
      const existing = input.id ? threads.find((thread) => thread.id === input.id) : undefined
      if (input.id && !existing) throw new Error('Unknown story thread')
      const title = (input.title ?? existing?.title ?? '').trim().slice(0, 80)
      if (!title || (threads.length >= 12 && !existing)) throw new Error('A title and at most 12 threads are required')
      const progress = input.progress ?? existing?.progress ?? 0
      const kind = input.kind ?? existing?.kind ?? 'curiosity'
      const status = input.status ?? existing?.status ?? 'active'
      if (
        !Number.isFinite(progress) ||
        progress < 0 ||
        progress > 100 ||
        !['reading', 'creative', 'curiosity', 'cooking', 'social', 'craft'].includes(kind) ||
        !['active', 'completed', 'paused'].includes(status)
      )
        throw new Error('Invalid story thread')
      const thread: WorldStoryThread = {
        id: existing?.id ?? `thread_${randomUUID().slice(0, 8)}`,
        title,
        kind,
        status: progress === 100 ? 'completed' : status,
        progress,
        lastStepNote: input.lastStepNote ?? existing?.lastStepNote,
        startedAt: existing?.startedAt ?? now,
        updatedAt: now
      }
      await this.store.saveCharacter({
        ...resident,
        storyThreads: [...threads.filter((t) => t.id !== thread.id), thread]
      })
      this.emitChange('thread:upserted', presetId)
      return thread
    })
  }

  async progressThread(presetId: string, now = Date.now()) {
    return this.advance(async () => {
      await this.ready()
      const resident = this.residentOf(presetId)
      if (!resident || normalizeSleepInfo(resident.sleep).state === 'asleep' || resident.activityKind === 'sleep')
        throw new Error('Resident unavailable or sleeping')
      const result = advanceStoryThread(resident.storyThreads ?? [], resident, now)
      await this.store.saveCharacter({ ...resident, storyThreads: result.threads })
      await this.appendResidentEvent(
        presetId,
        result.completedNow ? 'milestone' : 'thread_progress',
        result.updated.title,
        result.updated.lastStepNote ?? '',
        now
      )
      this.emitChange('thread:progress', presetId)
      return result.updated
    })
  }

  /** What another plugin needs to portray a resident right now; never calls a model. */
  lifeContext(presetId: string, now = Date.now()): ResidentLifeContext | undefined {
    const world = this.store.world
    const resident = this.residentOf(presetId)
    if (!world || !resident) return undefined
    const block = this.activeBlockOf(presetId, now)
    const day = logicalDayKey(now, world.settings.dayStartHour)
    return {
      presetId,
      displayName: resident.displayName,
      room: this.roomOf(resident.currentRoomId)?.name,
      activity: resident.activity,
      activityKind: resident.activityKind,
      mood: resident.mood,
      wearing: wearing(resident),
      illness: resident.life?.illness?.label,
      sleepDebtMin: resident.life?.sleepDebtMin ?? 0,
      phases: activePhases(resident, day).map((phase) => describePhase(phase, day)),
      skills: knownSkills(lifeOf(resident)).map((skill) => skill.id),
      coins: coinsOf(lifeOf(resident)),
      wish: resident.life?.wish && { name: resident.life.wish.name, price: resident.life.wish.price },
      incident: activeIncident(world, now)?.label,
      weather: world.weatherDetail || weatherLabelFor(world.weather, new Date(now).getHours()),
      season: dayContextFor(world, now).season,
      now: block?.current,
      next: block?.next
    }
  }

  /** Residents this one is currently at odds with. */
  quarrelsOf(presetId: string): string[] {
    return [...this.store.relations.values()]
      .filter((rel) => rel.conflict && (rel.presetA === presetId || rel.presetB === presetId))
      .map((rel) => (rel.presetA === presetId ? rel.presetB : rel.presetA))
  }

  private async changeLife(
    presetId: string,
    reason: string,
    change: (life: ResidentLife, day: string) => ResidentLife,
    now = Date.now()
  ) {
    return this.advance(async () => {
      await this.ready()
      const world = this.store.world
      const resident = this.residentOf(presetId)
      if (!world || !resident) throw new Error('Unknown resident')
      const life = change(lifeOf(resident), logicalDayKey(now, world.settings.dayStartHour))
      await this.store.saveCharacter({ ...resident, life })
      this.emitChange(reason, presetId)
      return life
    })
  }

  /** Changes what a resident wears for the rest of the day. */
  async wearOutfit(presetId: string, label: string): Promise<ResidentLife> {
    const text = label.trim().slice(0, 60)
    if (!text) throw new Error('An outfit description is required')
    return this.changeLife(presetId, 'resident:outfit', (life, day) => ({
      ...life,
      outfit: { label: text, day, source: 'chosen' }
    }))
  }

  /** Adds an outfit to the wardrobe daily outfits are picked from; an existing one gets the new tags. */
  async saveWardrobe(presetId: string, label: string, tags: readonly string[] = []): Promise<ResidentLife> {
    const text = label.trim().slice(0, 60)
    if (!text) throw new Error('An outfit description is required')
    return this.changeLife(presetId, 'resident:wardrobe', (life) => {
      const others = (life.wardrobe ?? []).filter((entry) => entry.label !== text)
      if (others.length >= MAX_WARDROBE) throw new Error(`The wardrobe holds at most ${MAX_WARDROBE} outfits`)
      const clean = [...new Set(tags.map((tag) => tag.trim().toLowerCase().slice(0, 24)).filter(Boolean))].slice(0, 8)
      return { ...life, wardrobe: [...others, { label: text, tags: clean }] }
    })
  }

  async removeFromWardrobe(presetId: string, label: string): Promise<ResidentLife> {
    return this.changeLife(presetId, 'resident:wardrobe', (life) => {
      const wardrobe = (life.wardrobe ?? []).filter((entry) => entry.label !== label.trim())
      if (wardrobe.length === (life.wardrobe ?? []).length) throw new Error('No such outfit in the wardrobe')
      return { ...life, wardrobe }
    })
  }

  /** Starts a stretch of days with its own focus. Plans made from the next day on follow it. */
  async startPhase(
    presetId: string,
    input: { title: string; note?: string; fromDay?: string; toDay: string; focus?: WorldLifePhase['focus'] }
  ): Promise<WorldLifePhase> {
    const title = input.title.trim().slice(0, 20)
    if (!title) throw new Error('A phase title is required')
    const id = `phase_${randomUUID().slice(0, 8)}`
    const life = await this.changeLife(presetId, 'resident:phase', (current, day) => {
      const fromDay = normalizeCalendarDate(input.fromDay ?? day, day)
      const toDay = normalizeCalendarDate(input.toDay, day)
      if (!parseDayKey(fromDay) || !parseDayKey(toDay)) throw new Error('Phase dates must be YYYY-MM-DD or relative')
      if (toDay < day || toDay < fromDay || diffDaysBetween(fromDay, toDay) > 180)
        throw new Error('A phase must end after it starts, not in the past, and last at most 180 days')
      const phases = (current.phases ?? []).filter((phase) => phase.toDay >= day)
      if (phases.length >= MAX_PHASES) throw new Error(`At most ${MAX_PHASES} phases can be kept`)
      const phase: WorldLifePhase = {
        id,
        title,
        note: input.note?.trim().slice(0, 80) || undefined,
        fromDay,
        toDay,
        focus: input.focus ?? 'free'
      }
      return { ...current, phases: [...phases, phase] }
    })
    return life.phases!.find((phase) => phase.id === id)!
  }

  async endPhase(presetId: string, phaseId: string): Promise<void> {
    await this.changeLife(presetId, 'resident:phase', (life) => {
      const phases = (life.phases ?? []).filter((phase) => phase.id !== phaseId)
      if (phases.length === (life.phases ?? []).length) throw new Error('Unknown life phase')
      return { ...life, phases }
    })
  }

  /** Chores, plant, notes and incidents at home. */
  household(): WorldHousehold {
    return householdOf(this.store.world)
  }

  async tidyHome(presetId: string, now = Date.now()): Promise<{ ok: boolean; message: string }> {
    return this.atHome(presetId, 'household:tidied', () => this.simulator.household.tidy(presetId, now))
  }

  async waterPlant(presetId: string, now = Date.now()): Promise<{ ok: boolean; message: string }> {
    return this.atHome(presetId, 'household:watered', () => this.simulator.household.water(presetId, now))
  }

  private async atHome<T>(presetId: string, reason: string, run: () => Promise<T>): Promise<T> {
    return this.advance(async () => {
      await this.ready()
      if (!this.store.world || !this.residentOf(presetId)) throw new Error('Unknown resident')
      const result = await run()
      this.emitChange(reason, presetId)
      return result
    })
  }

  /** Sticks a note on the fridge; `from` is a resident or `user`. Everyone it is meant for reads it once. */
  async leaveNote(input: { from: string; to?: string; text: string }, now = Date.now()): Promise<WorldNote> {
    return this.advance(async () => {
      await this.ready()
      const text = input.text.trim().slice(0, 120)
      if (!this.store.world || !text) throw new Error('A note needs a world and some text')
      if (input.from !== 'user' && !this.residentOf(input.from)) throw new Error('Unknown resident')
      if (input.to && (!this.residentOf(input.to) || input.to === input.from)) throw new Error('Unknown recipient')
      const note = await this.simulator.household.leaveNote({ from: input.from, to: input.to, text }, now)
      this.emitChange('household:note')
      return note
    })
  }

  async removeNote(id: string): Promise<void> {
    await this.advance(async () => {
      await this.ready()
      if (!this.store.world || !(await this.simulator.household.removeNote(id))) throw new Error('Unknown note')
      this.emitChange('household:note')
    })
  }

  /** What a resident saves for; bought on the first outing they can afford it. */
  async setWish(
    presetId: string,
    wish: { name: string; price: number; tags?: readonly string[] } | undefined,
    now = Date.now()
  ): Promise<ResidentLife> {
    const name = wish?.name.trim().slice(0, 40)
    if (wish && (!name || !Number.isFinite(wish.price) || wish.price < 1 || wish.price > MAX_WISH_PRICE))
      throw new Error(`A wish needs a name and a price between 1 and ${MAX_WISH_PRICE}`)
    return this.changeLife(
      presetId,
      'resident:wish',
      (life, day) => {
        const next: WorldWish | undefined = wish && {
          name: name!,
          price: Math.round(wish.price),
          tags: (wish.tags ?? [])
            .map((tag) => tag.trim().slice(0, 24))
            .filter(Boolean)
            .slice(0, 6),
          since: day,
          source: 'chosen'
        }
        return { ...life, wish: next }
      },
      now
    )
  }

  /** Remembers a promise made in a chat. It is only ever shown again in that conversation. */
  async addPromise(
    presetId: string,
    input: { conversationKey: string; text: string; by?: WorldPromise['by']; due?: string },
    now = Date.now()
  ): Promise<WorldPromise> {
    const text = input.text.trim().slice(0, 80)
    if (!text || !input.conversationKey) throw new Error('A promise needs a text and a conversation')
    return this.advance(async () => {
      await this.ready()
      const world = this.store.world
      const resident = this.residentOf(presetId)
      if (!world || !resident) throw new Error('Unknown resident')
      const day = logicalDayKey(now, world.settings.dayStartHour)
      const due = input.due ? normalizeCalendarDate(input.due, day) : undefined
      if (due && (!parseDayKey(due) || due < day)) throw new Error('The due date must be a day from today on')
      const promise: WorldPromise = {
        id: `promise_${randomUUID().slice(0, 8)}`,
        text,
        by: input.by ?? 'them',
        conversationKey: input.conversationKey,
        due,
        createdAt: now
      }
      const others = openPromises(resident.promises, day, now).filter(
        (item) => item.text !== text || item.conversationKey !== input.conversationKey
      )
      await this.store.saveCharacter({ ...resident, promises: [promise, ...others].slice(0, MAX_PROMISES) })
      this.emitChange('resident:promise', presetId)
      return promise
    })
  }

  /** Forgets a promise once it was kept or called off; a conversation can only settle its own. */
  async settlePromise(presetId: string, id: string, conversationKey?: string): Promise<void> {
    await this.advance(async () => {
      await this.ready()
      const resident = this.residentOf(presetId)
      if (!resident) throw new Error('Unknown resident')
      const before = resident.promises ?? []
      const after = before.filter(
        (item) => item.id !== id || (conversationKey !== undefined && item.conversationKey !== conversationKey)
      )
      if (after.length === before.length) throw new Error('Unknown promise')
      await this.store.saveCharacter({ ...resident, promises: after })
      this.emitChange('resident:promise', presetId)
    })
  }

  /** A resident's promises worth remembering right now, for one conversation only. */
  promisesIn(presetId: string, conversationKey: string, now = Date.now()): WorldPromise[] {
    const resident = this.residentOf(presetId)
    const world = this.store.world
    if (!resident || !world) return []
    return promisesDue(resident.promises, conversationKey, logicalDayKey(now, world.settings.dayStartHour), now)
  }

  /** Invites another resident; the plan lands on both days or on neither. */
  async planTogether(
    hostId: string,
    guestId: string,
    input: Pick<PlanInput, 'at' | 'activity' | 'kind' | 'mood'>,
    now = Date.now()
  ): Promise<{ ok: boolean; message: string }> {
    return this.advance(async () => {
      await this.ready()
      const world = this.store.world
      const host = this.residentOf(hostId)
      const guest = this.residentOf(guestId)
      if (!world || !host || !guest || hostId === guestId) return { ok: false, message: '找不到要邀请的室友' }
      const relation = this.store.relations.get(this.store.relationKey(world.id, hostId, guestId))
      if (relation?.conflict)
        return { ok: false, message: `${guest.displayName}还在为「${relation.conflict.reason}」生气，没有答应` }
      if ((relation?.affinity ?? 55) < 30) return { ok: false, message: `${guest.displayName}和你还不太熟，婉拒了` }

      const base = { ...input, source: 'invite' }
      const hostPlan = await this.schedules.resolvePlan(world, host, base, now)
      if (!hostPlan.ok) return hostPlan
      const guestPlan = await this.schedules.resolvePlan(world, guest, base, now)
      if (!guestPlan.ok) return { ok: false, message: `${guest.displayName}那边排不开：${guestPlan.message}` }
      const hostClash = this.schedules.clashWith(world, host, hostPlan)
      if (hostClash) return { ok: false, message: `你那段时间已经有「${hostClash}」了` }
      const guestClash = this.schedules.clashWith(world, guest, guestPlan)
      if (guestClash) return { ok: false, message: `${guest.displayName}那段时间要「${guestClash}」，来不了` }

      const applied = await this.schedules.applyPlan(world, host, { ...base, companion: guestId }, now)
      if (!applied.ok) return applied
      await this.schedules.applyPlan(world, guest, { ...base, companion: hostId }, now)
      for (const id of [hostId, guestId]) {
        await this.simulator.stepSingleResident(world, this.residentOf(id)!, now)
      }
      this.emitChange('plan:shared', hostId)
      return { ok: true, message: `${guest.displayName}答应了：${input.at} ${hostPlan.activity}` }
    })
  }

  async dream(presetId: string, now = Date.now()) {
    return this.advance(async () => {
      await this.ready()
      const resident = this.residentOf(presetId)
      const world = this.store.world
      if (!resident || !world || !world.settings.allowDreams) throw new Error('Dreams unavailable')
      const fragment = synthesizeDream(
        resident,
        this.eventsForPreset(presetId, 12),
        logicalDayKey(now, world.settings.dayStartHour),
        now
      )
      await this.store.saveCharacter({ ...resident, lastDream: fragment })
      await this.appendResidentEvent(presetId, 'dream', fragment.title, fragment.content, now)
      this.emitChange('resident:dream', presetId)
      return fragment
    })
  }

  async writeDiary(presetId: string, title: string, content: string, now = Date.now()) {
    return this.advance(async () => {
      await this.ready()
      const resident = this.residentOf(presetId)
      if (!resident || !title.trim() || !content.trim()) throw new Error('Resident, title and content are required')
      if (normalizeSleepInfo(resident.sleep).state === 'asleep' || resident.activityKind === 'sleep')
        throw new Error('Resident is sleeping')
      const event = await this.appendResidentEvent(
        presetId,
        'diary',
        title.trim().slice(0, 160),
        content.trim().slice(0, 4000),
        now
      )
      this.emitChange('diary:written', presetId)
      return event
    })
  }

  private async appendResidentEvent(
    presetId: string,
    kind: WorldEvent['kind'],
    title: string,
    content: string,
    now: number,
    partnerPresetId?: string
  ): Promise<WorldEvent> {
    const world = this.store.world!
    const resident = this.residentOf(presetId)!
    const event: WorldEvent = {
      id: `evt_${randomUUID().slice(0, 8)}`,
      worldId: world.id,
      presetId,
      partnerPresetId,
      roomId: resident.currentRoomId,
      kind,
      title,
      content,
      summary: title,
      createdAt: now,
      day: logicalDayKey(now, world.settings.dayStartHour)
    }
    await this.store.appendEvent(event)
    return event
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
    this.channelCache = []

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

    for (const resident of this.store.characters.values()) {
      const muted = await isResidentMuted(this.ctx, world, resident, now)
      if (muted !== (resident.muted === true)) await this.store.saveCharacter({ ...resident, muted })
    }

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
    if (orderedBy === 'resident' && coinsOf(lifeOf(resident)) < TAKEOUT_COST)
      return { ok: false, message: '零花钱不够点外卖了，先在家做点吃的吧' }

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
      ...(orderedBy === 'resident' ? { life: spend(lifeOf(latest), TAKEOUT_COST) } : {}),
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
    const resident = this.store.characters.get(presetId)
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
    if (obj.pluginKind === 'calendar') {
      const upcoming = this.upcomingCalendar(presetId, now)
        .slice(0, 6)
        .map((occ) => `${occ.date} ${occ.title}`)
        .join('；')
      await this.store.saveObject({ ...obj, state: { ...obj.state, upcomingCalendar: upcoming || '暂无临近安排' } })
    }
    const obs = await this.drivers.inspectObject({
      world,
      room,
      object: this.store.objects.get(obj.id) ?? obj,
      resident,
      now
    })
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
    if (input.objectId && (!obj || obj.roomId !== room.id)) return { ok: false, message: '物件不属于这个房间' }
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
      if (normalizeSleepInfo(resident.sleep).state === 'asleep' && !isOwnBed)
        return { ok: false, blockedBySleep: true, message: '角色已入睡，未执行交互' }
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
    await this.appendResidentEvent(
      resident.presetId,
      'visit',
      `来到${room.name}`,
      updated.activityDetail ?? activity,
      now
    )
    this.emitChange('resident:moved', resident.presetId)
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

  async recordChatInteraction(
    presetId: string,
    now: number,
    sharedIds: readonly string[],
    conversationKey?: string
  ): Promise<void> {
    const resident = this.store.characters.get(presetId)
    if (!resident) return
    const sharedSet = new Set(sharedIds)
    const pendingShares = resident.pendingShares.map((share) =>
      sharedSet.has(share.id) && !share.sharedAt ? { ...share, sharedAt: now } : share
    )
    const needs = applyNeedEffects(resident.needs, { social: 10, mood: 5 }, 15)
    const thoughts = resident.thoughts.filter((thought) => thought.source !== 'missing')
    let sleep = normalizeSleepInfo(resident.sleep)
    // Keep active groggy conversation alive for a short rolling grace window
    if (sleep.state === 'groggy' && sleep.awakeUntil) {
      const graceMin = Math.max(5, this.store.world?.settings.wakeGraceMinutes ?? 15)
      sleep = { ...sleep, awakeUntil: Math.max(sleep.awakeUntil, now + Math.round(graceMin * 0.6) * 60_000) }
    }
    await this.store.saveCharacter({
      ...resident,
      lastChatAt: now,
      thoughts,
      feltMissing: false,
      ...(conversationKey ? { life: rememberContact(lifeOf(resident), conversationKey, now) } : {}),
      needs,
      sleep,
      mood: deriveMoodLabel(needs, thoughts, now, sleep),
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
    if (reason === 'spatial:channel-deleted') this.channelCache = []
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
