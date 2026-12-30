import type { Context } from 'cordis'
import { Config } from './config'
import { registerSharedMemoryCommands } from './commands'
import { registerSharedMemorySchemas } from './schemas'
import SharedMemoryService from './service'

export { BOTS_SCHEMA_NAME, Config } from './config'
export { BINDINGS_TABLE, GROUPS_TABLE, type SharedBindingRow, type SharedGroupRow } from './database'
export {
  botKeyOf,
  impactOfIdentity,
  isSharedConversationKey,
  matchSharingGroup,
  parseBotKey,
  resolveCanonicalUser,
  SHARED_CONVERSATION_PREFIX,
  sharedConversationKey,
  targetOfIdentity
} from './resolver'
export { buildBotChoiceSchema } from './schemas'
export { default as SharedMemoryService } from './service'
export type {
  AdoptBindingInput,
  AdoptBindingResult,
  AdoptChatInput,
  AdoptChatResult,
  AdoptionPreview,
  BotDataSnapshot,
  LinkedAccount,
  PersonBindingPreview,
  SharingGroup,
  SharingImpact,
  SharingOptions,
  SharingTarget,
  SharingTargetKind,
  UserIdentityBinding
} from './types'

export const name = 'chatluna-shared-memory'

export const inject = {
  required: ['satori'],
  optional: [
    'chatluna:memory',
    'chatluna:character',
    'chat',
    'chatluna:chat_observer',
    'chatluna:identity',
    'chatluna:schemas',
    'database',
    'model',
    'koishi'
  ]
}

export function apply(ctx: Context, config: Config) {
  ctx.use(SharedMemoryService, config)
  registerSharedMemorySchemas(ctx)
  ctx.inject(['chatluna:shared_memory'], (scoped) => {
    registerSharedMemoryCommands(scoped, scoped.chatluna.shared_memory)
  })
}
