import type {
  ActivityKind,
  PresetSummary,
  WorldCharacter,
  WorldDraft,
  WorldItem,
  WorldMode,
  WorldObject,
  WorldRecord,
  WorldRoom,
  WorldScheduleRecord,
  WorldSettings,
  WorldSnapshot,
  WorldTemplate
} from 'chatluna-plugin-character-world'

export interface CharacterWorldWebuiState {
  readonly snapshot: WorldSnapshot
  readonly presets: readonly PresetSummary[]
  readonly hasDatabase: boolean
  readonly hasLlm: boolean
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
}

export interface ObjectAddPayload {
  readonly roomId: string
  readonly specKey: string
  readonly name?: string
  readonly description?: string
  readonly pos?: { readonly x: number; readonly y: number }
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
    'character-world.tick'(input: { allowAutonomous?: boolean }): WorldSnapshot
    'character-world.autonomous.trigger'(input: { presetId: string }): {
      readonly ran: boolean
      readonly action: string
      readonly reason?: string
    }
    'character-world.schedule.regenerate'(input: { presetId: string; forceLlm?: boolean }): WorldScheduleRecord
    'character-world.plan.apply'(input: PlanApplyPayload): { readonly ok: boolean; readonly message: string }
    'character-world.object.interact'(input: ObjectInteractPayload): { readonly ok: boolean; readonly message: string }
    'character-world.object.clearBadge'(input: { objectId: string }): { readonly ok: boolean }
    'character-world.object.add'(input: ObjectAddPayload): WorldObject
    'character-world.room.upsert'(input: Partial<WorldRoom> & { name: string }): WorldRoom
    'character-world.item.gift'(input: GiftItemPayload): WorldItem
    'character-world.item.delete'(input: { itemId: string }): { readonly ok: boolean }
    'character-world.resident.moveIn'(input: { presetId: string }): WorldCharacter
    'character-world.settings.update'(input: Partial<WorldSettings>): WorldRecord
  }
}
