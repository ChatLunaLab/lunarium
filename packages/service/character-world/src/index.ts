import type { Context } from 'cordis'
import { Schema } from '@chatluna/schema'
import CharacterWorldService from './service'
import type { CharacterWorldServiceConfig } from './types'

export * from './types'
export * from './calendar'
export * from './novelty'
export * from './groups'
export * from './life'
export * from './personal'
export * from './household'
export { CharacterWorldService }
export { BUILTIN_OBJECT_SPECS, instantiateObject, instantiateCustomAdapterObject } from './objects'
export { layoutRoom, ROOM_GRID, type LayoutHint, type LayoutItem, type LayoutZone } from './layout'
export { generateWorldDraft, collectCharacterPresets, buildResidentForExistingWorld } from './bootstrap'
export type { GenerateDraftInput } from './bootstrap'
export {
  defaultNeeds,
  normalizeNeeds,
  defaultSleepInfo,
  normalizeSleepInfo,
  decayNeeds,
  applyNeedEffects,
  needUrgency,
  upsertThought,
  deriveMoodLabel,
  weatherLabelFor,
  initialWeatherFor,
  mealWindowOf,
  mealWindowLabel,
  logicalDayKey,
  timeOfDayOf,
  formatClock
} from './needs'
export {
  ObjectDriverRegistry,
  describeObjectState,
  type AvailableToolSummary,
  type RegisteredDriverSummary,
  type BoundChannelSummary,
  type GroupDigest
} from './drivers'
export { generateDeterministicBlocks, repairBlocks } from './schedule'
export { appendPendingShare, eventSummaryFor, rankShares } from './recall'
export { PLAN_ELEMENT, WORLD_TOOLS, WorldEngineConfigSchema } from './engine'
export { fetchLocationWeather, type WeatherLookupResult } from './weather'

export const name = 'chatluna-character-world'

export const Config: Schema<CharacterWorldServiceConfig> = Schema.object({
  defaultMode: Schema.enum(['deterministic', 'hybrid', 'autonomous'])
    .default('hybrid')
    .description(
      '默认世界模拟模式：deterministic（零 Token 确定性模拟）、hybrid（混合每日日程与微场景）、autonomous（预设耦合自主生活心跳）'
    ),
  tickMinutes: Schema.natural().min(1).max(120).default(15).description('确定性世界推演步进周期（分钟，零 Token）'),
  idleFreezeDays: Schema.natural()
    .min(1)
    .max(30)
    .default(3)
    .description('连续无用户对话超过该天数后自动暂停后台 LLM 调用，切回零成本确定性模拟以防空转'),
  dailyLlmBudget: Schema.natural()
    .min(1)
    .max(50)
    .default(6)
    .description('自主模式下每位角色每日最大后台 LLM 行动次数上限'),
  model: Schema.string().default('@chat').description('用于世界初始化、每日日程规划与自主行动的模型别名'),
  smallModel: Schema.string().default('@small').description('用于角色间串门轻量微场景的小模型别名')
})

export const inject = {
  optional: [
    'database',
    'model',
    'chatluna:presets',
    'chatluna:character',
    'engines',
    'chat',
    'chatluna:chat_observer',
    'chatluna:core',
    'chatluna:prompt',
    'tools',
    'chatluna:memory',
    'chatluna:schedule',
    'sessions',
    'chatluna:routing'
  ]
}

export function apply(ctx: Context, config: CharacterWorldServiceConfig) {
  ctx.use(CharacterWorldService, config)
}
