import type { Context } from 'cordis'
import type {} from '@cordisjs/database'
import { normalizeNeeds, normalizeSleepInfo } from './needs'
import {
  DEFAULT_WORLD_SETTINGS,
  type HeartbeatRunRecord,
  type WorldAnalyticsSummary,
  type WorldCalendarEntry,
  type WorldCharacter,
  type WorldDeliveryOrder,
  type WorldEvent,
  type WorldItem,
  type WorldObject,
  type WorldRecord,
  type WorldRelation,
  type WorldRoom,
  type WorldScheduleRecord,
  type WorldTimelineFilter
} from './types'

declare module '@cordisjs/database' {
  interface Tables {
    chatluna_world: WorldRecord
    chatluna_world_room: WorldRoom
    chatluna_world_object: WorldObject
    chatluna_world_character: WorldCharacter
    chatluna_world_item: WorldItem
    chatluna_world_schedule: WorldScheduleRecord
    chatluna_world_event: WorldEvent
    chatluna_world_relation: WorldRelation
    chatluna_world_calendar: WorldCalendarEntry
  }
}

/** Registered synchronously so the store's first load already sees the tables. */
export function defineWorldTables(ctx: Context): void {
  const model = ctx.get('model')
  if (!model) return
  model.extend(
    'chatluna_world',
    {
      id: 'string(64)',
      name: 'string(128)',
      description: 'text',
      template: 'string(32)',
      weather: 'string(32)',
      weatherDetail: 'string(160)',
      weatherUpdatedAt: 'double',
      settings: 'json',
      household: 'json',
      createdAt: 'double',
      updatedAt: 'double'
    },
    { primary: 'id' }
  )
  model.extend(
    'chatluna_world_room',
    {
      id: 'string(64)',
      worldId: 'string(64)',
      name: 'string(128)',
      kind: 'string(32)',
      description: 'text',
      ownerPresetId: 'string(128)',
      theme: 'string(64)',
      tags: 'json',
      connectedRoomIds: 'json',
      layout: 'json',
      ambience: 'json'
    },
    { primary: 'id', indexes: ['worldId'] }
  )
  model.extend(
    'chatluna_world_object',
    {
      id: 'string(64)',
      worldId: 'string(64)',
      roomId: 'string(64)',
      specKey: 'string(64)',
      name: 'string(128)',
      icon: 'string(64)',
      description: 'text',
      pluginKind: 'string(32)',
      pluginId: 'string(128)',
      uiRoute: 'string(128)',
      toolNames: 'json',
      binding: 'json',
      pos: 'json',
      maxUsers: 'integer',
      reservedBy: 'json',
      state: 'json',
      affordances: 'json',
      badgeCount: 'integer',
      lastUsedAt: 'double',
      lastUsedBy: 'string(128)'
    },
    { primary: 'id', indexes: ['worldId', 'roomId'] }
  )
  model.extend(
    'chatluna_world_character',
    {
      id: 'string(64)',
      worldId: 'string(64)',
      presetId: 'string(128)',
      displayName: 'string(128)',
      avatarColor: 'string(32)',
      homeRoomId: 'string(64)',
      currentRoomId: 'string(64)',
      currentObjectId: 'string(64)',
      activity: 'string(128)',
      activityDetail: 'text',
      activityKind: 'string(32)',
      activityStartedAt: 'double',
      activityUntil: 'double',
      mood: 'string(64)',
      needs: 'json',
      thoughts: 'json',
      sleep: 'json',
      activeDelivery: 'json',
      personaProfile: 'json',
      recentAffordanceIds: 'json',
      pendingShares: 'json',
      promises: 'json',
      feltMissing: 'boolean',
      lastChatAt: 'double',
      lastTickAt: 'double',
      lastAutonomousAt: 'double',
      dailyLlmCalls: 'integer',
      dailyLlmDay: 'string(16)',
      storyThreads: 'json',
      channelCursors: 'json',
      actionCooldowns: 'json',
      recentActions: 'json',
      lastDream: 'json',
      muted: 'boolean',
      lastProactiveShareAt: 'double',
      life: 'json'
    },
    { primary: 'id', indexes: ['worldId', 'presetId'] }
  )
  model.extend(
    'chatluna_world_item',
    {
      id: 'string(64)',
      worldId: 'string(64)',
      ownerPresetId: 'string(128)',
      roomId: 'string(64)',
      objectId: 'string(64)',
      name: 'string(128)',
      kind: 'string(32)',
      description: 'text',
      tags: 'json',
      lureWeights: 'json',
      giftedBy: 'string(128)',
      meta: 'json',
      createdAt: 'double'
    },
    { primary: 'id', indexes: ['worldId', 'ownerPresetId', 'roomId'] }
  )
  model.extend(
    'chatluna_world_schedule',
    {
      id: 'string(128)',
      worldId: 'string(64)',
      presetId: 'string(128)',
      day: 'string(16)',
      blocks: 'json',
      calendarBaseBlocks: 'json',
      changes: 'json',
      pending: 'json',
      source: 'string(32)',
      generatedAt: 'double'
    },
    { primary: 'id', indexes: ['worldId', 'presetId', 'day'] }
  )
  model.extend(
    'chatluna_world_event',
    {
      id: 'string(64)',
      worldId: 'string(64)',
      presetId: 'string(128)',
      partnerPresetId: 'string(128)',
      roomId: 'string(64)',
      objectId: 'string(64)',
      kind: 'string(32)',
      title: 'string(160)',
      content: 'text',
      summary: 'text',
      day: 'string(16)',
      createdAt: 'double',
      meta: 'json'
    },
    { primary: 'id', indexes: ['worldId', 'presetId', 'day'] }
  )
  model.extend(
    'chatluna_world_relation',
    {
      id: 'string(128)',
      worldId: 'string(64)',
      presetA: 'string(128)',
      presetB: 'string(128)',
      affinity: 'double',
      label: 'string(64)',
      lastInteractionAt: 'double',
      sharedMemories: 'json',
      conflict: 'json'
    },
    { primary: 'id', indexes: ['worldId'] }
  )
  model.extend(
    'chatluna_world_calendar',
    {
      id: 'string(64)',
      worldId: 'string(64)',
      presetId: 'string(128)',
      title: 'string(160)',
      description: 'text',
      kind: 'string(32)',
      date: 'string(16)',
      time: 'string(16)',
      endTime: 'string(16)',
      recurrence: 'string(16)',
      tags: 'json',
      source: 'string(24)',
      completed: 'boolean',
      createdAt: 'double',
      updatedAt: 'double'
    },
    { primary: 'id', indexes: ['worldId', 'presetId', 'date'] }
  )
}

const MAX_EVENTS_IN_MEMORY = 400
const MAX_HEARTBEAT_LOG = 80
const ROUTINE_EVENT_RETENTION_MS = 30 * 24 * 3_600_000
/** Everyday noise; diaries, sketches, gifts, discoveries, dreams, calendar milestones and encounters are kept for good. */
const ROUTINE_EVENT_KINDS: WorldEvent['kind'][] = [
  'activity',
  'schedule',
  'offline_summary',
  'meal',
  'delivery',
  'wakeup',
  'plan',
  'schedule_fire',
  'channel_pulse',
  'hearsay',
  'health',
  'chore',
  'garden',
  'incident',
  'note'
]

/** The driver skips `undefined`, which would leave the old value of a cleared field in place. */
function clearedToNull(row: object): object {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value === undefined ? null : value]))
}

/** A `json` column that is empty reads back as `{}`; these fields are lists, so give them their shape back. */
const LIST_COLUMNS: Partial<Record<keyof WorldRows, readonly string[]>> = {
  chatluna_world_room: ['tags', 'connectedRoomIds'],
  chatluna_world_object: ['toolNames', 'affordances'],
  chatluna_world_character: [
    'thoughts',
    'recentAffordanceIds',
    'pendingShares',
    'promises',
    'recentActions',
    'storyThreads'
  ],
  chatluna_world_item: ['tags'],
  chatluna_world_schedule: ['blocks', 'calendarBaseBlocks', 'changes', 'pending'],
  chatluna_world_relation: ['sharedMemories'],
  chatluna_world_calendar: ['tags']
}

/** Empty columns come back as `null`; the rest of the service only knows unset fields. */
function nullToUnset<T extends object>(row: T, table?: keyof WorldRows): T {
  const lists = table ? LIST_COLUMNS[table] : undefined
  return Object.fromEntries(
    Object.entries(row)
      .filter(([, value]) => value !== null)
      .map(([key, value]) => {
        if (!lists?.includes(key)) return [key, value]
        if (Array.isArray(value)) return [key, value]
        return [key, value && typeof value === 'object' ? Object.values(value) : []]
      })
  ) as T
}

interface WorldRows {
  chatluna_world: WorldRecord
  chatluna_world_room: WorldRoom
  chatluna_world_object: WorldObject
  chatluna_world_character: WorldCharacter
  chatluna_world_item: WorldItem
  chatluna_world_schedule: WorldScheduleRecord
  chatluna_world_event: WorldEvent
  chatluna_world_relation: WorldRelation
  chatluna_world_calendar: WorldCalendarEntry
}
const DELIVERY_STATUSES = new Set(['ordered', 'arrived', 'eating'])

function isValidDelivery(order: WorldDeliveryOrder | undefined): order is WorldDeliveryOrder {
  return !!order?.dish && DELIVERY_STATUSES.has(order.status) && Number.isFinite(order.arrivesAt)
}

/**
 * Authoritative world state cache backed by optional Cordis database tables.
 * Supports full persistence when `database` is mounted and zero-config headless mode in unit tests.
 */
export class WorldStore {
  world: WorldRecord | undefined
  readonly rooms = new Map<string, WorldRoom>()
  readonly objects = new Map<string, WorldObject>()
  readonly characters = new Map<string, WorldCharacter>()
  readonly items = new Map<string, WorldItem>()
  readonly schedules = new Map<string, WorldScheduleRecord>()
  readonly relations = new Map<string, WorldRelation>()
  readonly calendarEntries = new Map<string, WorldCalendarEntry>()
  events: WorldEvent[] = []
  heartbeatLog: HeartbeatRunRecord[] = []
  private loaded = false
  private batchDepth = 0
  private readonly dirty = new Map<keyof WorldRows, Map<string, WorldRows[keyof WorldRows]>>()

  constructor(private readonly ctx: Context) {}

  /**
   * Collapses the writes made inside `run` into one upsert per table, keeping only the last version of each row.
   * Keep model calls out of `run`: rows saved by anyone meanwhile reach the database only when it ends.
   */
  async batch<T>(run: () => Promise<T>): Promise<T> {
    this.batchDepth += 1
    try {
      return await run()
    } finally {
      this.batchDepth -= 1
      if (this.batchDepth === 0) await this.flush()
    }
  }

  private async persist<K extends keyof WorldRows>(table: K, record: WorldRows[K]): Promise<void> {
    if (this.batchDepth > 0) {
      const rows = this.dirty.get(table) ?? new Map<string, WorldRows[keyof WorldRows]>()
      rows.set(record.id, record)
      this.dirty.set(table, rows)
      return
    }
    const db = this.ctx.get('database')
    if (db) await this.write(db, table, [record])
  }

  /** `persist` pairs each table with its own row type; the driver's generics cannot follow a table held in a variable. */
  private async write(db: Context['database'], table: keyof WorldRows, rows: WorldRows[keyof WorldRows][]) {
    await db.upsert(table, rows.map(clearedToNull) as never[])
  }

  private async flush(): Promise<void> {
    const pending = [...this.dirty]
    this.dirty.clear()
    const db = this.ctx.get('database')
    if (!db) return
    for (const [table, rows] of pending) await this.write(db, table, [...rows.values()])
  }

  /** Drops routine log rows past the retention window; `load` only ever reads the newest events anyway. */
  async pruneOldEvents(now: number): Promise<void> {
    const world = this.world
    const db = this.ctx.get('database')
    if (!world || !db) return
    await db.remove('chatluna_world_event', {
      worldId: world.id,
      $or: ROUTINE_EVENT_KINDS.map((kind) => ({ kind })),
      createdAt: { $lt: now - ROUTINE_EVENT_RETENTION_MS }
    })
  }

  /** Who is at an object, read from the residents themselves so it can never go stale. */
  occupantsOf(objectId: string): string[] {
    return [...this.characters.values()]
      .filter((char) => char.currentObjectId === objectId)
      .map((char) => char.presetId)
  }

  async load(): Promise<void> {
    if (this.loaded) return
    const db = this.ctx.get('database')
    if (!db) {
      this.loaded = true
      return
    }
    const worlds = await db.get('chatluna_world', {})
    const primary = worlds[0]
    if (!primary) {
      this.loaded = true
      return
    }
    this.world = {
      ...nullToUnset(primary, 'chatluna_world'),
      settings: { ...DEFAULT_WORLD_SETTINGS, ...primary.settings }
    }
    const worldId = primary.id
    const [rooms, objects, characters, items, schedules, relations, calendar, events] = await Promise.all([
      db.get('chatluna_world_room', { worldId }),
      db.get('chatluna_world_object', { worldId }),
      db.get('chatluna_world_character', { worldId }),
      db.get('chatluna_world_item', { worldId }),
      db.get('chatluna_world_schedule', { worldId }),
      db.get('chatluna_world_relation', { worldId }),
      db.get('chatluna_world_calendar', { worldId }),
      db.get('chatluna_world_event', { worldId }, { sort: { createdAt: 'desc' }, limit: MAX_EVENTS_IN_MEMORY })
    ])
    this.rooms.clear()
    for (const room of rooms) this.rooms.set(room.id, nullToUnset(room, 'chatluna_world_room'))
    this.objects.clear()
    for (const obj of objects) this.objects.set(obj.id, nullToUnset(obj, 'chatluna_world_object'))
    this.characters.clear()
    for (const char of characters) {
      this.characters.set(char.presetId, {
        ...nullToUnset(char, 'chatluna_world_character'),
        needs: normalizeNeeds(char.needs),
        sleep: normalizeSleepInfo(char.sleep),
        activeDelivery: isValidDelivery(char.activeDelivery) ? char.activeDelivery : undefined
      })
    }
    this.items.clear()
    for (const item of items) this.items.set(item.id, nullToUnset(item, 'chatluna_world_item'))
    this.schedules.clear()
    for (const schedule of schedules) this.schedules.set(schedule.id, nullToUnset(schedule, 'chatluna_world_schedule'))
    this.relations.clear()
    for (const rel of relations) this.relations.set(rel.id, nullToUnset(rel, 'chatluna_world_relation'))
    this.calendarEntries.clear()
    for (const entry of calendar) this.calendarEntries.set(entry.id, nullToUnset(entry, 'chatluna_world_calendar'))
    this.events = events.map((evt) => nullToUnset(evt, 'chatluna_world_event'))
    this.loaded = true
  }

  async saveWorld(record: WorldRecord): Promise<void> {
    this.world = record
    await this.persist('chatluna_world', record)
  }

  async replaceAll(data: {
    world: WorldRecord
    rooms: readonly WorldRoom[]
    objects: readonly WorldObject[]
    characters: readonly WorldCharacter[]
    items: readonly WorldItem[]
    relations: readonly WorldRelation[]
  }): Promise<void> {
    const db = this.ctx.get('database')
    const prevId = this.world?.id
    this.dirty.clear()
    if (db && prevId) {
      await Promise.all([
        db.remove('chatluna_world', { id: prevId }),
        db.remove('chatluna_world_room', { worldId: prevId }),
        db.remove('chatluna_world_object', { worldId: prevId }),
        db.remove('chatluna_world_character', { worldId: prevId }),
        db.remove('chatluna_world_item', { worldId: prevId }),
        db.remove('chatluna_world_schedule', { worldId: prevId }),
        db.remove('chatluna_world_event', { worldId: prevId }),
        db.remove('chatluna_world_relation', { worldId: prevId }),
        db.remove('chatluna_world_calendar', { worldId: prevId })
      ])
    }
    this.world = data.world
    this.rooms.clear()
    for (const room of data.rooms) this.rooms.set(room.id, room)
    this.objects.clear()
    for (const obj of data.objects) this.objects.set(obj.id, obj)
    this.characters.clear()
    for (const char of data.characters) this.characters.set(char.presetId, char)
    this.items.clear()
    for (const item of data.items) this.items.set(item.id, item)
    this.schedules.clear()
    this.relations.clear()
    for (const rel of data.relations) this.relations.set(rel.id, rel)
    this.calendarEntries.clear()
    this.events = []
    this.heartbeatLog = []
    this.loaded = true

    if (db) {
      await db.upsert('chatluna_world', [data.world])
      if (data.rooms.length > 0) await db.upsert('chatluna_world_room', [...data.rooms])
      if (data.objects.length > 0) await db.upsert('chatluna_world_object', [...data.objects])
      if (data.characters.length > 0) await db.upsert('chatluna_world_character', [...data.characters])
      if (data.items.length > 0) await db.upsert('chatluna_world_item', [...data.items])
      if (data.relations.length > 0) await db.upsert('chatluna_world_relation', [...data.relations])
    }
  }

  async saveRoom(room: WorldRoom): Promise<void> {
    this.rooms.set(room.id, room)
    await this.persist('chatluna_world_room', room)
  }

  async deleteRoom(roomId: string): Promise<void> {
    this.rooms.delete(roomId)
    for (const [id, obj] of this.objects) {
      if (obj.roomId === roomId) this.objects.delete(id)
    }
    const db = this.ctx.get('database')
    if (db) {
      await db.remove('chatluna_world_room', { id: roomId })
      await db.remove('chatluna_world_object', { roomId })
    }
  }

  async saveObject(obj: WorldObject): Promise<void> {
    this.objects.set(obj.id, obj)
    await this.persist('chatluna_world_object', obj)
  }

  async deleteObject(objectId: string): Promise<void> {
    this.objects.delete(objectId)
    this.dirty.get('chatluna_world_object')?.delete(objectId)
    const db = this.ctx.get('database')
    if (db) await db.remove('chatluna_world_object', { id: objectId })
  }

  async saveCharacter(char: WorldCharacter): Promise<void> {
    this.characters.set(char.presetId, char)
    await this.persist('chatluna_world_character', char)
  }

  async deleteCharacter(presetId: string): Promise<void> {
    const existing = this.characters.get(presetId)
    if (!existing) return
    this.characters.delete(presetId)
    const db = this.ctx.get('database')
    if (db) await db.remove('chatluna_world_character', { id: existing.id })
  }

  async saveItem(item: WorldItem): Promise<void> {
    this.items.set(item.id, item)
    await this.persist('chatluna_world_item', item)
  }

  async deleteItem(itemId: string): Promise<void> {
    this.items.delete(itemId)
    this.dirty.get('chatluna_world_item')?.delete(itemId)
    const db = this.ctx.get('database')
    if (db) await db.remove('chatluna_world_item', { id: itemId })
  }

  async saveSchedule(record: WorldScheduleRecord): Promise<void> {
    this.schedules.set(record.id, record)
    await this.persist('chatluna_world_schedule', record)
  }

  async pruneOldSchedules(keepDays: readonly string[], preserveFutureFromDay?: string): Promise<void> {
    const keep = new Set(keepDays)
    const removeIds: string[] = []
    for (const [id, record] of this.schedules) {
      if (
        !keep.has(record.day) &&
        (!preserveFutureFromDay ||
          (record.day < preserveFutureFromDay && !record.pending.some((plan) => plan.day >= preserveFutureFromDay)))
      ) {
        this.schedules.delete(id)
        removeIds.push(id)
      }
    }
    const db = this.ctx.get('database')
    if (db && removeIds.length > 0) {
      await db.remove('chatluna_world_schedule', { id: { $in: removeIds } })
    }
  }

  async saveCalendarEntry(entry: WorldCalendarEntry): Promise<void> {
    this.calendarEntries.set(entry.id, entry)
    await this.persist('chatluna_world_calendar', entry)
  }

  async deleteCalendarEntry(entryId: string): Promise<void> {
    this.calendarEntries.delete(entryId)
    this.dirty.get('chatluna_world_calendar')?.delete(entryId)
    const db = this.ctx.get('database')
    if (db) await db.remove('chatluna_world_calendar', { id: entryId })
  }

  recordHeartbeatRun(entry: HeartbeatRunRecord): void {
    this.heartbeatLog.unshift(entry)
    if (this.heartbeatLog.length > MAX_HEARTBEAT_LOG) {
      this.heartbeatLog = this.heartbeatLog.slice(0, MAX_HEARTBEAT_LOG)
    }
  }

  queryEvents(filter: WorldTimelineFilter = {}): WorldEvent[] {
    const kindSet = filter.kinds?.length ? new Set(filter.kinds) : undefined
    const search = filter.search?.trim().toLowerCase()
    const filtered = this.events.filter((ev) => {
      if (filter.presetId && ev.presetId !== filter.presetId && ev.partnerPresetId !== filter.presetId) return false
      if (filter.kind && ev.kind !== filter.kind) return false
      if (kindSet && !kindSet.has(ev.kind)) return false
      if (filter.day && ev.day !== filter.day) return false
      if (filter.fromDay && ev.day < filter.fromDay) return false
      if (filter.toDay && ev.day > filter.toDay) return false
      if (filter.roomId && ev.roomId !== filter.roomId) return false
      if (search) {
        const hay = `${ev.title} ${ev.summary} ${ev.content}`.toLowerCase()
        if (!hay.includes(search)) return false
      }
      return true
    })
    const offset = Math.max(0, Math.floor(filter.offset ?? 0))
    const limit = Math.max(1, Math.min(200, Math.floor(filter.limit ?? 80)))
    return filtered.slice(offset, offset + limit)
  }

  computeAnalytics(now: number, upcomingCalendarCount: number, windowDays = 7): WorldAnalyticsSummary {
    const cutoff = now - windowDays * 86_400_000
    const recent = this.events.filter((e) => e.createdAt >= cutoff && e.createdAt <= now)
    const eventsByKind: Record<string, number> = {}
    const days = new Set<string>()
    const activityTitles = new Set<string>()
    let activityTotal = 0
    let groupLurkCount = 0

    for (const ev of recent) {
      eventsByKind[ev.kind] = (eventsByKind[ev.kind] ?? 0) + 1
      days.add(ev.day)
      if (ev.kind === 'activity' || ev.kind === 'discovery' || ev.kind === 'diary' || ev.kind === 'search') {
        activityTotal += 1
        activityTitles.add(ev.title.trim())
      }
      if (ev.kind === 'group_lurk' || ev.kind === 'channel_pulse') groupLurkCount += 1
    }

    const diversityScore =
      activityTotal === 0 ? 100 : Math.round(Math.min(100, (activityTitles.size / activityTotal) * 100))

    const recentHeartbeats = this.heartbeatLog.filter((h) => h.timestamp >= cutoff && h.timestamp <= now)
    const executedHeartbeats = recentHeartbeats.filter((h) => h.outcome === 'executed' || h.outcome === 'idle').length
    const heartbeatSuccessRate =
      recentHeartbeats.length === 0 ? 100 : Math.round((executedHeartbeats / recentHeartbeats.length) * 100)

    const residentSummaries = [...this.characters.values()].map((char) => {
      const charActs = new Set(
        recent
          .filter(
            (e) =>
              e.presetId === char.presetId && (e.kind === 'activity' || e.kind === 'discovery' || e.kind === 'search')
          )
          .map((e) => e.title.trim())
      )
      return {
        presetId: char.presetId,
        displayName: char.displayName,
        mood: char.mood,
        activeThreads: (char.storyThreads ?? []).filter((t) => t.status === 'active').length,
        recentUniqueActivities: charActs.size,
        muted: char.muted === true
      }
    })

    return {
      windowDays,
      totalEvents: recent.length,
      eventsByKind,
      activeDays: days.size,
      diversityScore,
      heartbeatRuns: recentHeartbeats.length,
      heartbeatSuccessRate,
      groupLurkCount,
      calendarOccasionsUpcoming: upcomingCalendarCount,
      residentSummaries
    }
  }

  async appendEvent(event: WorldEvent): Promise<void> {
    this.events.unshift(event)
    if (this.events.length > MAX_EVENTS_IN_MEMORY) {
      this.events = this.events.slice(0, MAX_EVENTS_IN_MEMORY)
    }
    await this.persist('chatluna_world_event', event)
  }

  /** Events of a time range, read past the in-memory window when a database is mounted. */
  async eventsBetween(from: number, to: number): Promise<WorldEvent[]> {
    const db = this.ctx.get('database')
    const world = this.world
    const oldest = this.events.at(-1)
    if (!db || !world || this.events.length < MAX_EVENTS_IN_MEMORY || (oldest && oldest.createdAt <= from)) {
      return this.events.filter((evt) => evt.createdAt >= from && evt.createdAt < to)
    }
    const rows = await db.get(
      'chatluna_world_event',
      { worldId: world.id, createdAt: { $gte: from, $lt: to } },
      { sort: { createdAt: 'desc' } }
    )
    return rows.map((evt) => nullToUnset(evt, 'chatluna_world_event'))
  }

  async saveRelation(relation: WorldRelation): Promise<void> {
    this.relations.set(relation.id, relation)
    await this.persist('chatluna_world_relation', relation)
  }

  scheduleKey(worldId: string, presetId: string, day: string): string {
    return `${worldId}:${presetId}:${day}`
  }

  relationKey(worldId: string, presetA: string, presetB: string): string {
    const [first, second] = [presetA, presetB].sort()
    return `${worldId}:${first}:${second}`
  }
}
