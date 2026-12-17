import type {
  CharacterChatMigrationPlan,
  CharacterChatMigrationResult,
  CharacterPersonMigrationPlan,
  CharacterPersonMigrationResult
} from '@chatluna/character'
import type { MemoryMigrationPlan, MemoryMigrationResult, MemoryMigrationStrategy } from '@chatluna/memory'

export type SharingTargetKind = 'guild' | 'direct'

export interface SharingTarget {
  readonly kind: SharingTargetKind
  readonly platform: string
  /** Guild id for `kind === 'guild'`, or canonical/platform user id for `kind === 'direct'`. */
  readonly id: string
}

export interface SharingOptions {
  /** Share `@chatluna/memory` conversation-scoped long-term memories. */
  readonly memory: boolean
  /** Share `@chatluna/character` chat memory (`chat_*` / fallback channel cell). */
  readonly characterMemory: boolean
  /** Share character impressions, nicknames, facts, and person-scoped variables (e.g. favor). */
  readonly impression: boolean
}

export interface SharingGroup {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  /** Explicit member bots as `platform:selfId`. Unlisted bots stay strictly isolated. */
  readonly bots: readonly string[]
  /** Optional shared preset ID when bots in the group serve the same persona; empty preserves each route's preset. */
  readonly preset?: string | undefined
  /** `explicit` shares only listed `targets`; `all-matched` shares any matching guild/DM across member bots. */
  readonly scopeMode: 'explicit' | 'all-matched'
  readonly targets: readonly SharingTarget[]
  readonly shares: SharingOptions
  /** Optional opt-in: route outbound delivery to an online sibling bot when the target bot is offline. */
  readonly failoverDelivery?: boolean | undefined
  readonly source?: 'config' | 'database' | 'identity' | undefined
}

export interface LinkedAccount {
  readonly platform: string
  /** Optional bot `selfId` when different bots on the same platform receive distinct per-app openids. */
  readonly selfId?: string | undefined
  readonly userId: string
}

/** Explicit administrator-managed mapping between accounts belonging to the same person (never guessed by nickname). */
export interface UserIdentityBinding {
  readonly id: string
  readonly label?: string | undefined
  readonly canonicalPlatform: string
  readonly canonicalUserId: string
  readonly accounts: readonly LinkedAccount[]
  readonly source?: 'config' | 'database' | 'identity' | undefined
}

export interface SharingImpact {
  readonly groupId: string
  readonly groupName: string
  readonly bots: readonly string[]
  readonly sharedKey: string
  readonly shares: SharingOptions
}

export interface BotDataSnapshot {
  readonly bot: string
  readonly platform: string
  readonly selfId: string
  readonly rawConversationKey: string
  readonly memoryPlan?: MemoryMigrationPlan | undefined
  readonly characterChatPlan?: CharacterChatMigrationPlan | undefined
}

export interface AdoptionPreview {
  readonly groupId: string
  readonly groupName: string
  readonly presetId: string
  readonly target: SharingTarget
  readonly sharedConversationKey: string
  readonly members: readonly BotDataSnapshot[]
  readonly hasConflicts: boolean
}

export interface AdoptChatInput {
  readonly groupId: string
  readonly target: SharingTarget
  readonly sourceBot: string
  readonly presetId?: string | undefined
  readonly strategy?: MemoryMigrationStrategy | undefined
  readonly removeSource?: boolean | undefined
}

export interface AdoptChatResult {
  readonly groupId: string
  readonly sourceBot: string
  readonly sharedConversationKey: string
  readonly memory?: MemoryMigrationResult | undefined
  readonly characterChat?: CharacterChatMigrationResult | undefined
}

export interface PersonBindingPreview {
  readonly bindingId: string
  readonly presetId: string
  readonly canonical: { readonly platform: string; readonly userId: string }
  readonly accounts: readonly {
    readonly account: LinkedAccount
    readonly memoryPlan?: MemoryMigrationPlan | undefined
    readonly characterPersonPlan?: CharacterPersonMigrationPlan | undefined
  }[]
  readonly hasConflicts: boolean
}

export interface AdoptBindingInput {
  readonly bindingId: string
  readonly presetId: string
  readonly sourceAccount: LinkedAccount
  readonly strategy?: MemoryMigrationStrategy | undefined
  readonly removeSource?: boolean | undefined
}

export interface AdoptBindingResult {
  readonly bindingId: string
  readonly sourceAccount: LinkedAccount
  readonly canonical: { readonly platform: string; readonly userId: string }
  readonly memory?: MemoryMigrationResult | undefined
  readonly characterPerson?: CharacterPersonMigrationResult | undefined
}
