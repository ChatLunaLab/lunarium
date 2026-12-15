import type { Context } from 'cordis'
import { Config } from './config'
import { registerRequestCapture } from './capture'
import { PendingRequests } from './pending'
import { registerRequestSchemas } from './schemas'
import { registerHandleRequestTool } from './tool'

export {
  ALL_KINDS,
  ANY_BOT,
  BOT_SCHEMA_NAME,
  Config,
  DESTINATION_SCHEMA_NAME,
  destinationOf,
  effectiveRules,
  matchRule,
  OWNER_DESTINATION,
  type LegacyDestinationsConfig,
  type RequestRule
} from './config'
export { PendingRequests } from './pending'
export { buildBotSchema, buildDestinationSchema, selectedBotForPath } from './schemas'
export { settleRequest, type SettleResult } from './settle'
export { HANDLE_REQUEST_TOOL } from './tool'
export { buildWakePrompt, resolveDestinationRoutes, wakeRequest } from './wake'
export type {
  PlatformRequest,
  PlatformRequestAction,
  PlatformRequestDecision,
  PlatformRequestKind
} from './types'

export const name = 'chatluna-platform-requests'

export const inject = ['satori']

export function apply(ctx: Context, config: Config) {
  const pending = new PendingRequests()
  ctx.effect(() => () => pending.clear())
  registerRequestSchemas(ctx)
  registerRequestCapture(ctx, config, pending)
  registerHandleRequestTool(ctx, pending)
}
