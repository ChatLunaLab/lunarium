import type {
  AdoptBindingInput,
  AdoptBindingResult,
  AdoptChatInput,
  AdoptChatResult,
  AdoptionPreview,
  PersonBindingPreview,
  SharingGroup,
  SharingTarget,
  UserIdentityBinding
} from 'chatluna-plugin-shared-memory'

export interface BotOptionView {
  readonly key: string
  readonly platform: string
  readonly selfId: string
  readonly name: string
  readonly avatar?: string | undefined
  readonly online: boolean
}

export interface PresetOptionView {
  readonly id: string
  readonly name: string
}

export interface SharedMemorySnapshot {
  readonly canView: boolean
  readonly canManage: boolean
  readonly hasDatabase: boolean
  readonly groups: readonly SharingGroup[]
  readonly userBindings: readonly UserIdentityBinding[]
  readonly bots: readonly BotOptionView[]
  readonly presets: readonly PresetOptionView[]
}

declare module '@chatluna/ui-client/client' {
  interface States {
    'shared-memory.state': SharedMemorySnapshot
  }

  interface Actions {
    'shared-memory.group.save'(input: SharingGroup): SharingGroup
    'shared-memory.group.delete'(input: { id: string }): { ok: boolean }
    'shared-memory.binding.save'(input: UserIdentityBinding): UserIdentityBinding
    'shared-memory.binding.delete'(input: { id: string }): { ok: boolean }
    'shared-memory.adoption.preview'(input: {
      groupId: string
      target: SharingTarget
      presetId?: string | undefined
    }): AdoptionPreview
    'shared-memory.adoption.apply'(input: AdoptChatInput): AdoptChatResult
    'shared-memory.binding.preview'(input: { bindingId: string; presetId: string }): PersonBindingPreview
    'shared-memory.binding.apply'(input: AdoptBindingInput): AdoptBindingResult
  }
}
