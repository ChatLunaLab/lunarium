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
  | 'calendar'
  | 'dream'
  | 'hobby'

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

export type SeasonKind = 'spring' | 'summer' | 'autumn' | 'winter'

export interface DailyThemeSpec {
  readonly id: string
  readonly label: string
  readonly summary: string
  readonly moodBias: string
  readonly tags: readonly string[]
  readonly activityHints: readonly string[]
}

export interface WorldDayContext {
  readonly day: string
  readonly weekday: number
  readonly weekdayLabel: string
  readonly isWeekend: boolean
  readonly season: SeasonKind
  readonly seasonLabel: string
  readonly theme: DailyThemeSpec
  readonly weather: WeatherKind
  readonly weatherDetail?: string
  readonly todayOccasions: readonly CalendarOccurrence[]
  readonly upcomingOccasions: readonly CalendarOccurrence[]
}

export type CalendarEntryKind = 'holiday' | 'birthday' | 'anniversary' | 'plan' | 'reminder' | 'milestone'

export type CalendarRecurrence = 'none' | 'yearly' | 'monthly' | 'weekly'

export interface WorldCalendarEntry {
  readonly id: string
  readonly worldId: string
  /** Optional resident owner; omitted means shared across the entire world. */
  readonly presetId?: string
  readonly title: string
  readonly description?: string
  readonly kind: CalendarEntryKind
  /** `YYYY-MM-DD` for one-off or anchor date; `MM-DD` also supported for yearly recurring dates. */
  readonly date: string
  readonly time?: string
  readonly endTime?: string
  readonly recurrence: CalendarRecurrence
  readonly tags?: readonly string[]
  readonly source: 'builtin' | 'user' | 'chat' | 'resident' | 'schedule'
  readonly completed?: boolean
  readonly createdAt: number
  readonly updatedAt: number
}

export interface CalendarOccurrence {
  readonly entryId: string
  readonly title: string
  readonly description?: string
  readonly kind: CalendarEntryKind
  readonly date: string
  readonly time?: string
  readonly endTime?: string
  readonly presetId?: string
  readonly source: WorldCalendarEntry['source']
  /** 0 = today, 1 = tomorrow, negative = past. */
  readonly daysAway: number
  readonly recurring: boolean
}

export interface CalendarScheduleJobSummary {
  readonly id: string
  readonly label: string
  readonly kind: 'once' | 'cron'
  readonly nextFireAt?: number
  readonly target?: string
  readonly presetId?: string
}

export interface CalendarDayOverview {
  readonly day: string
  readonly weekday: number
  readonly isWeekend: boolean
  readonly isToday: boolean
  readonly occasions: readonly CalendarOccurrence[]
  readonly scheduleCount: number
  readonly diaryCount: number
  readonly eventCount: number
  readonly scheduledJobs: readonly CalendarScheduleJobSummary[]
}

export interface CalendarMonthView {
  readonly month: string
  readonly days: readonly CalendarDayOverview[]
  readonly upcoming: readonly CalendarOccurrence[]
  readonly scheduledJobs: readonly CalendarScheduleJobSummary[]
}

export interface WorldDreamFragment {
  readonly id: string
  readonly day: string
  readonly title: string
  readonly content: string
  readonly mood: string
  readonly motifs: readonly string[]
  readonly createdAt: number
}

export interface WorldStoryThread {
  readonly id: string
  readonly title: string
  readonly kind: 'reading' | 'creative' | 'curiosity' | 'cooking' | 'social' | 'craft'
  readonly status: 'active' | 'completed' | 'paused'
  /** 0..100 progress across multiple days. */
  readonly progress: number
  readonly lastStepNote?: string
  readonly startedAt: number
  readonly updatedAt: number
}

export type ChannelKind = 'group' | 'private' | 'unknown'

export interface ChannelExplorationSummary {
  readonly conversationKey: string
  readonly label: string
  readonly presetId: string
  readonly kind: ChannelKind
  readonly unreadCount: number
  readonly recentMessageCount: number
  readonly activeSpeakers: readonly string[]
  readonly hotTopics: readonly string[]
  readonly lastMessageAt?: number
  readonly lastBrowsedAt?: number
  readonly snippet?: string
}

export type HeartbeatOutcome = 'executed' | 'idle' | 'skipped' | 'blocked_rumination' | 'failed'

export interface HeartbeatRunRecord {
  readonly id: string
  readonly worldId: string
  readonly presetId: string
  readonly timestamp: number
  readonly outcome: HeartbeatOutcome
  readonly action: string
  readonly reason?: string
  readonly detail?: string
  readonly proactiveShared?: boolean
  readonly ruminationBlocked?: boolean
  readonly durationMs?: number
}

export interface WorldTimelineFilter {
  readonly presetId?: string
  readonly kind?: WorldEventKind
  readonly kinds?: readonly WorldEventKind[]
  readonly day?: string
  readonly fromDay?: string
  readonly toDay?: string
  readonly roomId?: string
  readonly search?: string
  readonly offset?: number
  readonly limit?: number
}

export interface WorldAnalyticsSummary {
  readonly windowDays: number
  readonly totalEvents: number
  readonly eventsByKind: Record<string, number>
  readonly activeDays: number
  /** 0..100 score measuring how varied recent activities are across the window. */
  readonly diversityScore: number
  readonly heartbeatRuns: number
  readonly heartbeatSuccessRate: number
  readonly groupLurkCount: number
  readonly calendarOccasionsUpcoming: number
  readonly residentSummaries: readonly {
    readonly presetId: string
    readonly displayName: string
    readonly mood: string
    readonly activeThreads: number
    readonly recentUniqueActivities: number
    readonly muted: boolean
  }[]
}

export interface WorldWardrobeEntry {
  readonly label: string
  /** Season, weather or `celebration` tags steer when it is picked. */
  readonly tags?: readonly string[]
}

export interface WorldOutfit {
  readonly label: string
  readonly day: string
  readonly source: 'auto' | 'chosen'
}

export interface WorldIllness {
  readonly label: string
  readonly cause: string
  readonly since: number
  readonly recoversAt: number
}

/** A stretch of days with its own focus, such as an exam week or a trip. */
export interface WorldLifePhase {
  readonly id: string
  readonly title: string
  readonly note?: string
  readonly fromDay: string
  readonly toDay: string
  /** `busy` turns the working hours of a zero-token day over to this phase. */
  readonly focus: 'busy' | 'free'
}

export type WorldSkillId = 'cooking' | 'drawing' | 'writing' | 'music' | 'study'

/** Something a resident saves pocket money for. */
export interface WorldWish {
  readonly name: string
  readonly price: number
  readonly tags?: readonly string[]
  readonly since: string
  readonly source: 'auto' | 'chosen'
}

/** Something promised in a chat, only ever brought up in that same conversation. */
export interface WorldPromise {
  readonly id: string
  readonly text: string
  /** `them`: promised to the resident; `me`: promised by the resident. */
  readonly by: 'them' | 'me'
  readonly conversationKey: string
  readonly due?: string
  readonly createdAt: number
}

export interface WorldPlant {
  readonly name: string
  /** 0..100; at 100 it is harvested and a new one is planted. */
  readonly growth: number
  readonly moisture: number
  readonly plantedDay: string
  readonly wateredBy?: string
}

export interface WorldIncident {
  readonly kind: 'power' | 'water' | 'network' | 'cat' | 'treat'
  readonly label: string
  readonly since: number
  readonly until: number
}

/** A note on the fridge. */
export interface WorldNote {
  readonly id: string
  /** A resident's preset id, or `user`. */
  readonly from: string
  /** Unset when it is for everyone. */
  readonly to?: string
  readonly text: string
  /** Set on notes the simulation writes itself. */
  readonly topic?: 'pantry'
  readonly at: number
  readonly readBy: readonly string[]
}

/** What the residents share, stored as one column of the world. */
export interface WorldHousehold {
  readonly tidiness: number
  readonly notes: readonly WorldNote[]
  readonly settledDay?: string
  readonly duty?: { readonly presetId: string; readonly done: boolean }
  readonly plant?: WorldPlant
  readonly incident?: WorldIncident
  readonly incidentDay?: string
  /** Monday of the week the last get-together was held in. */
  readonly gatheringWeek?: string
}

/** Slow-moving condition of a resident, stored as one column. */
export interface ResidentLife {
  readonly outfit?: WorldOutfit
  readonly wardrobe?: readonly WorldWardrobeEntry[]
  readonly illness?: WorldIllness
  readonly recoveredAt?: number
  readonly sleepDay?: string
  /** Minutes slept during `sleepDay`; unset while that day is only partly observed. */
  readonly sleptMin?: number
  readonly sleepDebtMin?: number
  readonly phases?: readonly WorldLifePhase[]
  /** Monday of the week the last recap was considered in. */
  readonly recapWeek?: string
  /** What the last weekly recap concluded; feeds planning until the next one. */
  readonly insights?: readonly string[]
  /** Days each skill was practised on. */
  readonly skills?: Partial<Record<WorldSkillId, number>>
  readonly practised?: { readonly day: string; readonly skills: readonly WorldSkillId[] }
  readonly coins?: number
  readonly allowanceDay?: string
  readonly wish?: WorldWish
  /** When each conversation last had a turn. */
  readonly contacts?: Readonly<Record<string, number>>
}

/** Read-only view of a resident for other plugins (image generation, voice, sharing). */
export interface ResidentLifeContext {
  readonly presetId: string
  readonly displayName: string
  readonly room?: string
  readonly activity: string
  readonly activityKind: ActivityKind
  readonly mood: string
  readonly wearing?: string
  readonly illness?: string
  readonly sleepDebtMin: number
  readonly phases: readonly string[]
  skills: readonly WorldSkillId[]
  readonly coins: number
  readonly wish?: Pick<WorldWish, 'name' | 'price'>
  /** What is going on at home right now, such as a power cut. */
  readonly incident?: string
  readonly weather: string
  readonly season: SeasonKind
  readonly now?: WorldScheduleBlock
  readonly next?: WorldScheduleBlock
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
  /** Promises made in chats; each is only ever shown again in its own conversation. */
  readonly promises?: readonly WorldPromise[]
  /** Whether the resident already felt that nobody had talked to them; cleared by the next chat. */
  readonly feltMissing?: boolean
  readonly lastChatAt: number
  readonly lastTickAt: number
  readonly lastAutonomousAt: number
  readonly dailyLlmCalls: number
  readonly dailyLlmDay: string
  /** Multi-day ongoing personal threads (hobbies, books, projects). */
  readonly storyThreads?: readonly WorldStoryThread[]
  /** Per-channel last-read timestamp for incremental group chat exploration. */
  readonly channelCursors?: Record<string, number>
  /** Per-action last-executed timestamp for autonomous heartbeat cooldowns. */
  readonly actionCooldowns?: Record<string, number>
  /** Recent autonomous action names for short-term anti-repetition. */
  readonly recentActions?: readonly string[]
  /** Most recent morning dream spliced from yesterday's memories. */
  readonly lastDream?: WorldDreamFragment
  /** Whether the resident is muted in ChatLuna character engine. */
  readonly muted?: boolean
  /** Last proactive share timestamp for spam protection. */
  readonly lastProactiveShareAt?: number
  readonly life?: ResidentLife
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
  /** An unresolved quarrel; cleared once they make up. */
  readonly conflict?: { readonly since: number; readonly reason: string }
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
  /** The resident this block is shared with. */
  readonly companion?: string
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
  readonly companion?: string
}

export interface WorldScheduleRecord {
  readonly id: string
  readonly worldId: string
  readonly presetId: string
  readonly day: string
  readonly blocks: readonly WorldScheduleBlock[]
  readonly calendarBaseBlocks?: readonly WorldScheduleBlock[]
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
  | 'calendar'
  | 'dream'
  | 'gift_exchange'
  | 'schedule_fire'
  | 'channel_pulse'
  | 'milestone'
  | 'thread_progress'
  | 'hearsay'
  | 'health'
  | 'recap'
  | 'chore'
  | 'garden'
  | 'incident'
  | 'note'
  | 'gathering'
  | 'wish'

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
  /** Generate morning dreams spliced from yesterday's memories after real sleep. */
  readonly allowDreams?: boolean
  /** Rainy outings can end in a cold. */
  readonly allowIllness?: boolean
  /** Residents retell each other's harmless news when they meet. */
  readonly allowGossip?: boolean
  /** Small surprises at home, such as a power cut or a visiting cat. */
  readonly allowIncidents?: boolean
  /** Use chat_observer metadata & per-channel read cursors when browsing group chats. */
  readonly allowGroupObserver?: boolean
  /** How many recent days of activities/topics are tracked by the anti-repetition rumination gate (1..14). */
  readonly antiRepetitionWindowDays?: number
  /** How many days ahead upcoming calendar occasions appear in prompts & morning thoughts (1..14). */
  readonly calendarLeadDays?: number
  /** Minimum cooldown (minutes) between proactive outreach messages per resident. */
  readonly proactiveCooldownMin?: number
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
  readonly household?: WorldHousehold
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
  readonly calendar: readonly WorldCalendarEntry[]
  readonly upcomingCalendar: readonly CalendarOccurrence[]
  readonly dayContext?: WorldDayContext
  readonly channels: readonly ChannelExplorationSummary[]
  readonly heartbeatLog: readonly HeartbeatRunRecord[]
  readonly analytics?: WorldAnalyticsSummary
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
  allowDreams: true,
  allowIllness: true,
  allowGossip: true,
  allowIncidents: true,
  allowGroupObserver: true,
  antiRepetitionWindowDays: 4,
  calendarLeadDays: 5,
  proactiveCooldownMin: 120,
  allowedAutonomousTools: [],
  browseChannels: [],
  customHeartbeatActions: [],
  defaultObjectMode: 'simulator',
  wakeGraceMinutes: 15,
  weatherSource: 'auto'
}
