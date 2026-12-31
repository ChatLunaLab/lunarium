import type { SchemaDocument } from '@chatluna/schema'
import type {
  ActivityKind,
  AvailableToolSummary,
  BoundChannelSummary,
  CharacterWorldService,
  ObjectDriverMode,
  ObjectObservation,
  PresetSummary,
  RegisteredDriverSummary,
  ResidentLife,
  ResidentLifeContext,
  ResidentSleepInfo,
  WakeUpStyle,
  WorldCharacter,
  WorldDeliveryOrder,
  WorldDraft,
  WorldItem,
  WorldLifePhase,
  WorldMode,
  WorldNote,
  WorldObject,
  WorldObjectBinding,
  WorldRecord,
  WorldRoom,
  WorldScheduleRecord,
  WorldSettings,
  WorldSnapshot,
  WorldTemplate,
  WorldTimelineFilter
} from 'chatluna-plugin-character-world'

export interface CharacterWorldWebuiState {
  readonly snapshot: WorldSnapshot
  readonly presets: readonly PresetSummary[]
  readonly hasDatabase: boolean
  readonly hasLlm: boolean
  readonly availableTools: readonly AvailableToolSummary[]
  readonly drivers: readonly RegisteredDriverSummary[]
  readonly boundChannels: readonly BoundChannelSummary[]
  readonly settingsSchema: SchemaDocument
  readonly settingsValue: Record<string, unknown>
  readonly objectSpecs: readonly {
    readonly key: string
    readonly name: string
    readonly icon: string
    readonly description: string
    readonly pluginKind: string
  }[]
}

export interface GenerateDraftPayload {
  readonly template: WorldTemplate
  readonly presetIds: readonly string[]
  readonly mode?: WorldMode
  readonly useLlm?: boolean
  readonly model?: string
  readonly worldName?: string
  readonly customPrompt?: string
}

export interface PlanApplyPayload {
  readonly presetId: string
  readonly at: string
  readonly activity: string
  readonly kind?: ActivityKind
  readonly mood?: string
}

export interface ObjectInteractPayload {
  readonly presetId: string
  readonly roomId: string
  readonly objectId?: string
  readonly note?: string
  readonly forceWake?: boolean
}

export interface ObjectAddPayload {
  readonly roomId: string
  readonly specKey: string
  readonly name?: string
  readonly description?: string
  readonly binding?: WorldObjectBinding
}

export interface ObjectConfigurePayload {
  readonly objectId: string
  readonly name?: string
  readonly description?: string
  readonly binding?: WorldObjectBinding
}

export interface DeliveryOrderPayload {
  readonly presetId: string
  readonly dish: string
  readonly shop?: string
  readonly note?: string
  readonly etaMin?: number
  readonly wakeIfAsleep?: boolean
}

export interface GiftItemPayload {
  readonly presetId: string
  readonly name: string
  readonly description?: string
  readonly roomId?: string
  readonly objectId?: string
  readonly tags?: readonly string[]
}

declare module '@chatluna/ui-client/client' {
  interface States {
    'character-world.state': CharacterWorldWebuiState
  }

  interface Actions {
    'character-world.draft.generate'(input: GenerateDraftPayload): WorldDraft
    'character-world.draft.commit'(input: { draft: WorldDraft }): WorldSnapshot
    'character-world.tick'(input: { allowAutonomous?: boolean; forceStep?: boolean }): WorldSnapshot
    'character-world.advance'(input: { minutes?: number }): WorldSnapshot
    'character-world.autonomous.trigger'(input: { presetId: string; customActionId?: string }): {
      readonly ran: boolean
      readonly action: string
      readonly reason?: string
    }
    'character-world.resident.wakeUp'(input: { presetId: string; style?: WakeUpStyle; message?: string }): {
      readonly ok: boolean
      readonly message: string
      readonly grumpiness: number
      readonly sleep?: ResidentSleepInfo
    }
    'character-world.resident.sleep'(input: { presetId: string }): { readonly ok: boolean; readonly message: string }
    'character-world.resident.rerollActivity'(input: { presetId: string }): {
      readonly ok: boolean
      readonly message: string
    }
    'character-world.delivery.order'(input: DeliveryOrderPayload): {
      readonly ok: boolean
      readonly message: string
      readonly order?: WorldDeliveryOrder
    }
    'character-world.schedule.regenerate'(input: { presetId: string; forceLlm?: boolean }): WorldScheduleRecord
    'character-world.schedule.regenerateBlock'(input: { presetId: string; blockIndex: number; forceLlm?: boolean }): {
      readonly ok: boolean
      readonly message: string
    }
    'character-world.schedule.updateBlock'(input: {
      presetId: string
      blockIndex: number
      activity?: string
      kind?: ActivityKind
      mood?: string
      detail?: string
    }): { readonly ok: boolean; readonly message: string }
    'character-world.plan.apply'(input: PlanApplyPayload): { readonly ok: boolean; readonly message: string }
    'character-world.object.inspect'(input: { presetId: string; objectId: string }): ObjectObservation
    'character-world.object.interact'(input: ObjectInteractPayload): {
      readonly ok: boolean
      readonly blockedBySleep?: boolean
      readonly message: string
      readonly observation?: string
      readonly usedMode?: ObjectDriverMode
      readonly driverLabel?: string
    }
    'character-world.object.configure'(input: ObjectConfigurePayload): WorldObject
    'character-world.object.delete'(input: { objectId: string }): { readonly ok: boolean }
    'character-world.object.clearBadge'(input: { objectId: string }): { readonly ok: boolean }
    'character-world.object.add'(input: ObjectAddPayload): WorldObject
    'character-world.room.upsert'(input: Partial<WorldRoom> & { name: string }): WorldRoom
    'character-world.room.regenerate'(input: { roomId: string }): { readonly ok: boolean; readonly message: string }
    'character-world.item.gift'(input: GiftItemPayload): WorldItem
    'character-world.item.delete'(input: { itemId: string }): { readonly ok: boolean }
    'character-world.resident.moveIn'(input: { presetId: string }): WorldCharacter
    'character-world.settings.update'(input: Partial<WorldSettings> | Record<string, unknown>): WorldRecord
    'character-world.calendar.list'(input: { presetId?: string }): ReturnType<CharacterWorldService['calendarEntries']>
    'character-world.calendar.month'(input: {
      presetId?: string
      month?: string
    }): Awaited<ReturnType<CharacterWorldService['calendarMonth']>>
    'character-world.calendar.create'(
      input: Parameters<CharacterWorldService['upsertCalendar']>[0]
    ): Awaited<ReturnType<CharacterWorldService['upsertCalendar']>>
    'character-world.calendar.update'(input: {
      id: string
      patch: Parameters<CharacterWorldService['upsertCalendar']>[0]
    }): Awaited<ReturnType<CharacterWorldService['upsertCalendar']>>
    'character-world.calendar.delete'(input: { id: string }): { readonly ok: boolean }
    'character-world.channels.list'(input: {
      presetId?: string
    }): Awaited<ReturnType<CharacterWorldService['listChannels']>>
    'character-world.channels.explore'(input: {
      presetId: string
      conversationKey?: string
    }): Awaited<ReturnType<CharacterWorldService['exploreGroups']>>
    'character-world.item.use'(input: {
      presetId: string
      itemId: string
    }): Awaited<ReturnType<CharacterWorldService['useItem']>>
    'character-world.item.transfer'(input: { presetId: string; recipientPresetId: string; itemId: string }): WorldItem
    'character-world.timeline.query'(input: WorldTimelineFilter): ReturnType<CharacterWorldService['timeline']>
    'character-world.analytics.get'(input: { windowDays?: number }): ReturnType<CharacterWorldService['analytics']>
    'character-world.heartbeat.log'(input: { presetId?: string }): ReturnType<CharacterWorldService['heartbeatLog']>
    'character-world.resident.move'(input: {
      presetId: string
      roomId: string
      note?: string
    }): Awaited<ReturnType<CharacterWorldService['moveResident']>>
    'character-world.resident.dream'(input: { presetId: string }): Awaited<ReturnType<CharacterWorldService['dream']>>
    'character-world.thread.list'(input: { presetId: string }): ReturnType<CharacterWorldService['threads']>
    'character-world.thread.upsert'(input: {
      presetId: string
      thread: Parameters<CharacterWorldService['upsertThread']>[1]
    }): Awaited<ReturnType<CharacterWorldService['upsertThread']>>
    'character-world.thread.progress'(input: {
      presetId: string
    }): Awaited<ReturnType<CharacterWorldService['progressThread']>>
    'character-world.resident.life'(input: { presetId: string }): ResidentLifeContext
    'character-world.outfit.wear'(input: { presetId: string; label: string }): ResidentLife
    'character-world.wardrobe.save'(input: { presetId: string; label: string; tags?: string[] }): ResidentLife
    'character-world.wardrobe.remove'(input: { presetId: string; label: string }): ResidentLife
    'character-world.phase.start'(input: {
      presetId: string
      title: string
      note?: string
      fromDay?: string
      toDay: string
      focus?: WorldLifePhase['focus']
    }): WorldLifePhase
    'character-world.phase.end'(input: { presetId: string; id: string }): { readonly ok: boolean }
    'character-world.plan.together'(input: {
      presetId: string
      recipientPresetId: string
      at: string
      activity: string
      kind?: 'free' | 'outing'
    }): { readonly ok: boolean; readonly message: string }
    'character-world.home.tidy'(input: { presetId: string }): { readonly ok: boolean; readonly message: string }
    'character-world.home.water'(input: { presetId: string }): { readonly ok: boolean; readonly message: string }
    'character-world.home.note'(input: { from: string; to?: string; text: string }): WorldNote
    'character-world.home.note.remove'(input: { id: string }): { readonly ok: boolean }
    'character-world.resident.wish'(input: {
      presetId: string
      wish?: { name: string; price: number; tags?: string[] }
    }): ResidentLife
    'character-world.weather.refresh'(input: Record<string, never>): {
      readonly ok: boolean
      readonly message: string
    }
  }
}
