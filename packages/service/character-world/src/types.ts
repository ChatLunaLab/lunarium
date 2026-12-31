import type { Context } from 'cordis'

export type WorldMode = 'deterministic' | 'hybrid' | 'autonomous'

export type WorldTemplate = 'shared_apartment' | 'neighborhood'

export type RoomKind = 'common' | 'bedroom' | 'study' | 'kitchen' | 'balcony' | 'yard' | 'custom'

export type ActivityKind = 'sleep' | 'busy' | 'free' | 'outing'

export type ObjectPluginKind =
  | 'calendar'
  | 'computer'
  | 'phone'
  | 'diary'
  | 'bookshelf'
  | 'album'
  | 'easel'
  | 'microphone'
  | 'window'
  | 'door'
  | 'furniture'
  | 'custom'

export type WorldNeedKey = 'energy' | 'hunger' | 'mood' | 'social' | 'curiosity' | 'creativity' | 'comfort'

export type WorldNeeds = Record<WorldNeedKey, number>

export type ThoughtCategory =
  | 'conversation'
  | 'weather'
  | 'discovery'
  | 'gift'
  | 'social'
  | 'routine'
  | 'creative'
  | 'sleep'
  | 'food'

export interface WorldThought {
  readonly id: string
  readonly category: ThoughtCategory
  readonly label: string
  /** Valence contribution to overall mood (-20..+20). */
  readonly valence: number
  readonly expiresAt: number
  readonly createdAt: number
  readonly source?: string
}

export type SleepState = 'awake' | 'asleep' | 'groggy'

export type WakeUpStyle = 'natural' | 'gentle' | 'abrupt' | 'chat' | 'delivery'

export interface ResidentSleepInfo {
  readonly state: SleepState
  readonly asleepSince?: number
  readonly naturalWakeAt?: number
  /** Sleep inertia end timestamp; while groggy, mood/thoughts reflect grogginess & grumpiness. */
  readonly inertiaUntil?: number
  /** Temporary awake grace window during sleep blocks so follow-up chat messages don't immediately turn-skip. */
  readonly awakeUntil?: number
  /** 0 = calm, 1 = sleepy/drowsy, 2 = annoyed/grumpy, 3 = really grumpy (起床气). */
  readonly grumpiness: number
  /** How many times sleep was disturbed tonight; resets after natural wake or new day. */
  readonly disturbedCount: number
  readonly wokenBy?: WakeUpStyle
  readonly lastWokenAt?: number
}

export type DeliveryStatus = 'ordered' | 'arrived' | 'eating' | 'completed' | 'missed'

export interface WorldDeliveryOrder {
  readonly id: string
  readonly dish: string
  readonly shop?: string
  readonly note?: string
  readonly orderedBy: 'resident' | 'user'
  readonly status: DeliveryStatus
  readonly orderedAt: number
  readonly arrivesAt: number
  readonly arrivedAt?: number
  readonly startedEatingAt?: number
  readonly hungerRestore: number
}

export type ObjectDriverMode = 'device' | 'tool' | 'simulator' | 'rule' | 'disabled'

export interface WorldObjectBinding {
  readonly mode: ObjectDriverMode
  /** Registered external device driver id (e.g., future `plugin:computer-use`, `plugin:browser`, IoT). */
  readonly driverId?: string
  /** Registered ChatLuna tool name when `mode === 'tool'` (e.g., `web_search`, `draw`, `memory_search`). */
  readonly toolName?: string
  /** Optional per-object override for world-simulator LLM; falls back to `world.settings.simModel || smallModel`. */
  readonly simModel?: string
  /** Optional flavor prompt hint when `mode === 'simulator'`. */
  readonly simPrompt?: string
  /** Fallback strategy when bound device/tool is temporarily unavailable. */
  readonly fallbackMode?: 'simulator' | 'rule' | 'disabled'
}

export interface ObjectCapability {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly effect: 'read' | 'write'
}

export interface ObjectDriverContext {
  readonly world: WorldRecord
  readonly room: WorldRoom
  readonly object: WorldObject
  readonly resident: WorldCharacter
  readonly now: number
  readonly action?: string
  readonly args?: Record<string, unknown>
}

export interface ObjectArtifact {
  readonly kind: 'image' | 'link' | 'audio' | 'text'
  readonly title: string
  readonly content: string
}

export interface ObjectObservation {
  readonly ok: boolean
  readonly usedMode: ObjectDriverMode
  readonly driverLabel: string
  readonly summary: string
  /** Rich stateful observation returned to character LLM (`world_look` / `world_interact`) and WebUI. */
  readonly observation: string
  /** Persisted onto `object.state` so subsequent inspections see consistent device/screen/object state. */
  readonly statePatch?: Record<string, string | number | boolean>
  readonly createdItem?: Omit<WorldItem, 'id' | 'worldId' | 'createdAt'>
  readonly needDelta?: Partial<Record<WorldNeedKey, number>>
  readonly thought?: {
    readonly category: ThoughtCategory
    readonly label: string
    readonly valence: number
  }
  readonly shareSummary?: string
  readonly artifacts?: readonly ObjectArtifact[]
}

export interface ObjectDriverAvailability {
  readonly available: boolean
  readonly reason?: string
  readonly resolvedTarget?: string
}

/**
 * Pluggable object execution driver interface.
 * External plugins (such as future real-device / `computer_use` / browser / IoT plugins)
 * register via `ctx.chatluna.character_world.registerObjectDriver(driver)` with zero core edits.
 */
export interface WorldObjectDriver {
  readonly id: string
  readonly mode: ObjectDriverMode
  readonly label: string
  readonly description: string
  readonly supportedKinds?: readonly ObjectPluginKind[]
  availability(ctx: Context, obj: WorldObject, world: WorldRecord): ObjectDriverAvailability
  capabilities(ctx: Context, obj: WorldObject): readonly ObjectCapability[]
  inspect(ctx: Context, req: ObjectDriverContext): Promise<ObjectObservation>
  interact(ctx: Context, req: ObjectDriverContext): Promise<ObjectObservation>
}

export interface WorldAffordance {
  readonly id: string
  readonly label: string
  readonly mode: 'zero_llm' | 'llm_optional' | 'llm_only'
  readonly activityKind: ActivityKind
  /** Min and max dwell time in simulated minutes. */
  readonly durationRangeMin: readonly [number, number]
  readonly needEffects: Partial<Record<WorldNeedKey, number>>
  readonly tags: readonly string[]
  /** Zero-LLM flavor log templates supporting `{name}`, `{room}`, `{object}`, `{weather}`, `{item}`. */
  readonly templateLogs: readonly string[]
  readonly autonomousHint?: string
  /** Optional active clock window in 24h hours `[startHour, endHour)` (wraps across midnight if start > end). */
  readonly timeWindow?: readonly [number, number]
}

export interface WorldRoom {
  readonly id: string
  readonly worldId: string
  readonly name: string
  readonly kind: RoomKind
  readonly description: string
  readonly ownerPresetId?: string
  readonly theme: string
  readonly tags: readonly string[]
  readonly connectedRoomIds: readonly string[]
  /** Layout coordinates on the 2D floorplan grid (0..100 normalized). */
  readonly layout: {
    readonly x: number
    readonly y: number
    readonly w: number
    readonly h: number
  }
  readonly ambience: {
    readonly lighting: 'bright' | 'warm' | 'dim' | 'night'
    readonly soundscape?: string
  }
}

export type WallSide = 'north' | 'west'

export interface WorldObjectPos {
  readonly x: number
  readonly y: number
  readonly w?: number
  readonly d?: number
  readonly wall?: WallSide
}

export interface WorldObject {
  readonly id: string
  readonly worldId: string
  readonly roomId: string
  /** Built-in spec the object was created from; plugin adapter objects have none. */
  readonly specKey?: string
  readonly name: string
  readonly icon: string
  readonly description: string
  readonly pluginKind: ObjectPluginKind
  readonly pluginId?: string
  readonly uiRoute?: string
  readonly toolNames?: readonly string[]
  /** Execution driver binding: real device / registered tool / simulator LLM / deterministic rule / disabled. */
  readonly binding?: WorldObjectBinding
  /** Center inside its room in percent; `w`/`d` are footprint cells on `ROOM_GRID`; `wall` marks wall mounts. */
  readonly pos: WorldObjectPos
  readonly maxUsers: number
  /** Residents at the object right now; derived for snapshots, never read back from storage. */
  readonly reservedBy: readonly string[]
  readonly state: Record<string, string | number | boolean>
  readonly affordances: readonly WorldAffordance[]
  readonly badgeCount: number
  readonly lastUsedAt?: number
  readonly lastUsedBy?: string
}

export type WorldItemKind = 'personal' | 'gift' | 'artifact' | 'postcard' | 'bookmark' | 'note' | 'artwork' | 'food'

export interface WorldItem {
  readonly id: string
  readonly worldId: string
  readonly ownerPresetId?: string
  readonly roomId?: string
  readonly objectId?: string
  readonly name: string
  readonly kind: WorldItemKind
  readonly description: string
  readonly tags: readonly string[]
  /** Travel-Frog style weight boosts applied to matching affordances/outing discoveries (e.g. `{ tea: 1.5, art: 2 }`). */
  readonly lureWeights: Record<string, number>
  readonly giftedBy?: string
  readonly meta?: Record<string, string | number | boolean>
  readonly createdAt: number
}

export interface ResidentPersonaProfile {
  readonly traits: readonly string[]
  readonly interests: readonly string[]
  readonly voiceHint: string
  readonly customRoutines: readonly string[]
  readonly outingDestinations: readonly string[]
  readonly curiosityTopics: readonly string[]
  readonly sleepWindow?: string
  readonly busyWindows: readonly string[]
}

export interface PendingShare {
  readonly id: string
  readonly eventId?: string
  readonly summary: string
  readonly salience: number
  readonly createdAt: number
  readonly sharedAt?: number
}

export interface WorldCharacter {
  readonly id: string
  readonly worldId: string
  readonly presetId: string
  readonly displayName: string
  readonly avatarColor: string
  readonly homeRoomId: string
  readonly currentRoomId: string
  readonly currentObjectId?: string
  readonly activity: string
  readonly activityDetail?: string
  readonly activityKind: ActivityKind
  readonly activityStartedAt: number
  readonly activityUntil: number
  readonly mood: string
  readonly needs: WorldNeeds
  readonly thoughts: readonly WorldThought[]
  readonly sleep?: ResidentSleepInfo
  readonly activeDelivery?: WorldDeliveryOrder
  readonly personaProfile: ResidentPersonaProfile
  readonly recentAffordanceIds: readonly string[]
  readonly pendingShares: readonly PendingShare[]
  readonly lastChatAt: number
  readonly lastTickAt: number
  readonly lastAutonomousAt: number
  readonly dailyLlmCalls: number
  readonly dailyLlmDay: string
}

export interface WorldRelation {
  readonly id: string
  readonly worldId: string
  readonly presetA: string
  readonly presetB: string
  /** 0..100 familiarity & warmth between two co-living characters. */
  readonly affinity: number
  readonly label: string
  readonly lastInteractionAt: number
  readonly sharedMemories: readonly string[]
}

export interface WorldScheduleBlock {
  readonly start: string
  readonly end: string
  readonly kind: ActivityKind
  readonly activity: string
  readonly mood: string
  readonly detail?: string
  readonly roomId?: string
  readonly objectId?: string
}

export interface WorldScheduleChange {
  readonly at: number
  readonly source: string
  readonly summary: string
  readonly previous?: string
  /** The block a `<plan>` agreed on, so regenerating the day can put it back. */
  readonly plan?: WorldScheduleBlock
}

export interface WorldPendingPlan {
  readonly day: string
  readonly start: string
  readonly end: string
  readonly kind: ActivityKind
  readonly activity: string
  readonly mood?: string
  readonly source: string
}

export interface WorldScheduleRecord {
  readonly id: string
  readonly worldId: string
  readonly presetId: string
  readonly day: string
  readonly blocks: readonly WorldScheduleBlock[]
  readonly changes: readonly WorldScheduleChange[]
  readonly pending: readonly WorldPendingPlan[]
  readonly source: 'generated' | 'deterministic' | 'fallback'
  readonly generatedAt: number
}

export type WorldEventKind =
  | 'activity'
  | 'visit'
  | 'social'
  | 'discovery'
  | 'diary'
  | 'draw'
  | 'search'
  | 'voice'
  | 'memory'
  | 'gift'
  | 'plan'
  | 'schedule'
  | 'offline_summary'
  | 'meal'
  | 'delivery'
  | 'wakeup'
  | 'group_lurk'
  | 'custom_heartbeat'

export interface WorldEvent {
  readonly id: string
  readonly worldId: string
  readonly presetId: string
  readonly partnerPresetId?: string
  readonly roomId?: string
  readonly objectId?: string
  readonly kind: WorldEventKind
  readonly title: string
  readonly content: string
  readonly summary: string
  readonly day: string
  readonly createdAt: number
  readonly meta?: Record<string, string | number | boolean>
}

export type WeatherKind = 'sunny' | 'cloudy' | 'rainy' | 'breezy' | 'starry'

export type WeatherSourceMode = 'auto' | 'direct' | 'virtual'

export interface CustomHeartbeatAction {
  readonly id: string
  readonly name: string
  readonly prompt: string
  readonly enabled: boolean
  /** Optional preferred object kind (e.g. 'phone', 'computer', 'diary') */
  readonly objectKind?: ObjectPluginKind
}

export interface WorldSettings {
  readonly mode: WorldMode
  readonly dayStartHour: number
  readonly tickIntervalMin: number
  readonly autonomousIntervalMin: number
  readonly dailyLlmBudgetPerResident: number
  readonly dailySocialSceneCap: number
  readonly idleFreezeDays: number
  readonly quietHours: readonly [number, number]
  readonly allowAutonomousSearch: boolean
  readonly allowAutonomousDraw: boolean
  readonly allowAutonomousGroupBrowse: boolean
  readonly allowAutonomousDelivery: boolean
  readonly allowProactiveShare: boolean
  /** Tools autonomous exploration may call; empty means every tool declared read-only. */
  readonly allowedAutonomousTools?: readonly string[]
  /** Optional channel/conversationKey allowlist for multi-group lurking; empty means all channels bound to that preset. */
  readonly browseChannels?: readonly string[]
  /** User-defined custom autonomous heartbeat actions & prompts. */
  readonly customHeartbeatActions?: readonly CustomHeartbeatAction[]
  /** Global default execution strategy for interactive objects without explicit binding. */
  readonly defaultObjectMode?: ObjectDriverMode
  /** Wake-up grace period (minutes) when woken during sleep before automatically falling back asleep. */
  readonly wakeGraceMinutes?: number
  /** Optional city/region name for real-world weather lookup (e.g. "上海", "杭州", "Tokyo"). */
  readonly weatherLocation?: string
  /** Weather lookup mode: `auto` (LLM + web_search, fallback direct HTTP), `direct` (HTTP only), `virtual` (simulated). */
  readonly weatherSource?: WeatherSourceMode
  readonly model?: string
  readonly smallModel?: string
  /** Dedicated model for stateful world/furniture simulation (defaults to smallModel || model). */
  readonly simModel?: string
  readonly customPrompt?: string
}

export interface WorldRecord {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly template: WorldTemplate
  readonly weather: WeatherKind
  /** Human-readable real weather summary when a location is configured (e.g. "杭州 11°C · 多云微凉"). */
  readonly weatherDetail?: string
  readonly weatherUpdatedAt: number
  readonly settings: WorldSettings
  readonly createdAt: number
  readonly updatedAt: number
}

export interface WorldDraft {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly template: WorldTemplate
  readonly usedLlm: boolean
  readonly settings: WorldSettings
  readonly rooms: WorldRoom[]
  readonly objects: WorldObject[]
  readonly residents: WorldCharacter[]
  readonly items: WorldItem[]
  readonly relations: WorldRelation[]
}

export interface WorldSnapshot {
  readonly world?: WorldRecord
  readonly rooms: readonly WorldRoom[]
  readonly objects: readonly WorldObject[]
  readonly residents: readonly WorldCharacter[]
  readonly items: readonly WorldItem[]
  readonly relations: readonly WorldRelation[]
  readonly schedules: readonly WorldScheduleRecord[]
  readonly events: readonly WorldEvent[]
  readonly now: number
  readonly timeOfDay: 'morning' | 'afternoon' | 'evening' | 'night'
}

export interface PresetSummary {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly persona: string
  readonly style?: string
  readonly interests: readonly string[]
  readonly sleepWindow?: string
  readonly busyWindows: readonly string[]
  readonly residentInWorld: boolean
}

export interface WorldObjectAdapter {
  readonly id: string
  readonly pluginKind: ObjectPluginKind
  readonly pluginId?: string
  readonly uiRoute?: string
  readonly label: string
  readonly icon: string
  readonly defaultAffordances: readonly WorldAffordance[]
}

export interface WorldChangeEvent {
  readonly worldId: string
  readonly reason: string
  readonly presetId?: string
}

export interface CharacterWorldServiceConfig {
  readonly defaultMode: WorldMode
  readonly tickMinutes: number
  readonly idleFreezeDays: number
  readonly dailyLlmBudget: number
  readonly model: string
  readonly smallModel: string
}

export interface WorldEngineExtensionConfig {
  readonly enabled: boolean
  readonly injectLogs: boolean
  readonly logLimit: number
  readonly directTriggers: readonly string[]
}

export const DEFAULT_WORLD_SETTINGS: WorldSettings = {
  mode: 'hybrid',
  dayStartHour: 6,
  tickIntervalMin: 15,
  autonomousIntervalMin: 45,
  dailyLlmBudgetPerResident: 6,
  dailySocialSceneCap: 4,
  idleFreezeDays: 3,
  quietHours: [23, 7],
  allowAutonomousSearch: true,
  allowAutonomousDraw: false,
  allowAutonomousGroupBrowse: true,
  allowAutonomousDelivery: true,
  allowProactiveShare: false,
  allowedAutonomousTools: [],
  browseChannels: [],
  customHeartbeatActions: [],
  defaultObjectMode: 'simulator',
  wakeGraceMinutes: 15,
  weatherSource: 'auto'
}
