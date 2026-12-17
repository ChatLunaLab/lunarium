import type { Context } from 'cordis'
import type {} from '@cordisjs/plugin-database'
import { normalizeNeeds, normalizeSleepInfo } from './needs'
import {
  DEFAULT_WORLD_SETTINGS,
  type WorldCharacter,
  type WorldDeliveryOrder,
  type WorldEvent,
  type WorldItem,
  type WorldObject,
  type WorldRecord,
  type WorldRelation,
  type WorldRoom,
  type WorldScheduleRecord
} from './types'

declare module '@cordisjs/plugin-database' {
  interface Tables {
    chatluna_world: WorldRecord
    chatluna_world_room: WorldRoom
    chatluna_world_object: WorldObject
    chatluna_world_character: WorldCharacter
    chatluna_world_item: WorldItem
    chatluna_world_schedule: WorldScheduleRecord
    chatluna_world_event: WorldEvent
    chatluna_world_relation: WorldRelation
  }
}

export function defineWorldTables(ctx: Context): void {
  ctx.inject(['model'], (scope) => {
    scope.model.extend(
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
        createdAt: 'double',
        updatedAt: 'double'
      },
      { primary: 'id' }
    )
    scope.model.extend(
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
    scope.model.extend(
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
    scope.model.extend(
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
        lastChatAt: 'double',
        lastTickAt: 'double',
        lastAutonomousAt: 'double',
        dailyLlmCalls: 'integer',
        dailyLlmDay: 'string(16)'
      },
      { primary: 'id', indexes: ['worldId', 'presetId'] }
    )
    scope.model.extend(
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
    scope.model.extend(
      'chatluna_world_schedule',
      {
        id: 'string(128)',
        worldId: 'string(64)',
        presetId: 'string(128)',
        day: 'string(16)',
        blocks: 'json',
        changes: 'json',
        pending: 'json',
        source: 'string(32)',
        generatedAt: 'double'
      },
      { primary: 'id', indexes: ['worldId', 'presetId', 'day'] }
    )
    scope.model.extend(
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
    scope.model.extend(
      'chatluna_world_relation',
      {
        id: 'string(128)',
        worldId: 'string(64)',
        presetA: 'string(128)',
        presetB: 'string(128)',
        affinity: 'double',
        label: 'string(64)',
        lastInteractionAt: 'double',
        sharedMemories: 'json'
      },
      { primary: 'id', indexes: ['worldId'] }
    )
  })
}

const MAX_EVENTS_IN_MEMORY = 400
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
  events: WorldEvent[] = []
  private loaded = false

  constructor(private readonly ctx: Context) {}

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
      ...primary,
      settings: { ...DEFAULT_WORLD_SETTINGS, ...primary.settings }
    }
    const worldId = primary.id
    const [rooms, objects, characters, items, schedules, relations, events] = await Promise.all([
      db.get('chatluna_world_room', { worldId }),
      db.get('chatluna_world_object', { worldId }),
      db.get('chatluna_world_character', { worldId }),
      db.get('chatluna_world_item', { worldId }),
      db.get('chatluna_world_schedule', { worldId }),
      db.get('chatluna_world_relation', { worldId }),
      db.get('chatluna_world_event', { worldId })
    ])
    this.rooms.clear()
    for (const room of rooms) this.rooms.set(room.id, room)
    this.objects.clear()
    for (const obj of objects) this.objects.set(obj.id, obj)
    this.characters.clear()
    for (const char of characters) {
      this.characters.set(char.presetId, {
        ...char,
        needs: normalizeNeeds(char.needs),
        sleep: normalizeSleepInfo(char.sleep),
        activeDelivery: isValidDelivery(char.activeDelivery) ? char.activeDelivery : undefined
      })
    }
    this.items.clear()
    for (const item of items) this.items.set(item.id, item)
    this.schedules.clear()
    for (const schedule of schedules) this.schedules.set(schedule.id, schedule)
    this.relations.clear()
    for (const rel of relations) this.relations.set(rel.id, rel)
    this.events = events.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_EVENTS_IN_MEMORY)
    this.loaded = true
  }

  async saveWorld(record: WorldRecord): Promise<void> {
    this.world = record
    const db = this.ctx.get('database')
    if (db) await db.upsert('chatluna_world', [record])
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
    if (db && prevId) {
      await Promise.all([
        db.remove('chatluna_world', { id: prevId }),
        db.remove('chatluna_world_room', { worldId: prevId }),
        db.remove('chatluna_world_object', { worldId: prevId }),
        db.remove('chatluna_world_character', { worldId: prevId }),
        db.remove('chatluna_world_item', { worldId: prevId }),
        db.remove('chatluna_world_schedule', { worldId: prevId }),
        db.remove('chatluna_world_event', { worldId: prevId }),
        db.remove('chatluna_world_relation', { worldId: prevId })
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
    this.events = []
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
    const db = this.ctx.get('database')
    if (db) await db.upsert('chatluna_world_room', [room])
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
    const db = this.ctx.get('database')
    if (db) await db.upsert('chatluna_world_object', [obj])
  }

  async deleteObject(objectId: string): Promise<void> {
    this.objects.delete(objectId)
    const db = this.ctx.get('database')
    if (db) await db.remove('chatluna_world_object', { id: objectId })
  }

  async saveCharacter(char: WorldCharacter): Promise<void> {
    this.characters.set(char.presetId, char)
    const db = this.ctx.get('database')
    if (db) await db.upsert('chatluna_world_character', [char])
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
    const db = this.ctx.get('database')
    if (db) await db.upsert('chatluna_world_item', [item])
  }

  async deleteItem(itemId: string): Promise<void> {
    this.items.delete(itemId)
    const db = this.ctx.get('database')
    if (db) await db.remove('chatluna_world_item', { id: itemId })
  }

  async saveSchedule(record: WorldScheduleRecord): Promise<void> {
    this.schedules.set(record.id, record)
    const db = this.ctx.get('database')
    if (db) await db.upsert('chatluna_world_schedule', [record])
  }

  async pruneOldSchedules(keepDays: readonly string[]): Promise<void> {
    const keep = new Set(keepDays)
    const removeIds: string[] = []
    for (const [id, record] of this.schedules) {
      if (!keep.has(record.day)) {
        this.schedules.delete(id)
        removeIds.push(id)
      }
    }
    const db = this.ctx.get('database')
    if (db && removeIds.length > 0) {
      await db.remove('chatluna_world_schedule', { id: { $in: removeIds } })
    }
  }

  async appendEvent(event: WorldEvent): Promise<void> {
    this.events.unshift(event)
    if (this.events.length > MAX_EVENTS_IN_MEMORY) {
      this.events = this.events.slice(0, MAX_EVENTS_IN_MEMORY)
    }
    const db = this.ctx.get('database')
    if (db) await db.upsert('chatluna_world_event', [event])
  }

  async saveRelation(relation: WorldRelation): Promise<void> {
    this.relations.set(relation.id, relation)
    const db = this.ctx.get('database')
    if (db) await db.upsert('chatluna_world_relation', [relation])
  }

  scheduleKey(worldId: string, presetId: string, day: string): string {
    return `${worldId}:${presetId}:${day}`
  }

  relationKey(worldId: string, presetA: string, presetB: string): string {
    const [first, second] = [presetA, presetB].sort()
    return `${worldId}:${first}:${second}`
  }
}
