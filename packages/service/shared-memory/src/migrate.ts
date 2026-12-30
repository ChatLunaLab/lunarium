import type { Context } from 'cordis'
import { type RouteIdentity, routeIdOf } from '@chatluna/satori'
import type {} from '@chatluna/character'
import type {} from '@chatluna/memory'
import { parseBotKey, sharedConversationKey } from './resolver'
import type {
  AdoptBindingInput,
  AdoptBindingResult,
  AdoptChatInput,
  AdoptChatResult,
  AdoptionPreview,
  BotDataSnapshot,
  PersonBindingPreview,
  SharingGroup,
  SharingTarget,
  UserIdentityBinding
} from './types'

function rawIdentityOf(bot: { platform: string; selfId: string }, target: SharingTarget): RouteIdentity {
  if (target.kind === 'direct') {
    return { platform: bot.platform, selfId: bot.selfId, userId: target.id, isDirect: true }
  }
  return {
    platform: bot.platform,
    selfId: bot.selfId,
    guildId: target.id,
    channelId: target.id,
    userId: '',
    isDirect: false
  }
}

/** Preview existing per-bot memories & character chat memory before adopting into a sharing group's canonical key. */
export async function previewGroupAdoption(
  ctx: Context,
  group: SharingGroup,
  target: SharingTarget,
  presetId = group.preset || '*'
): Promise<AdoptionPreview> {
  const sharedKey = sharedConversationKey(group.id, target.kind, target.platform, target.id)
  const memory = ctx.get('chatluna:memory')
  const character = ctx.get('chatluna:character')

  const members: BotDataSnapshot[] = []
  let hasConflicts = false

  for (const botKey of group.bots) {
    const parsed = parseBotKey(botKey)
    if (!parsed) continue
    // Only bots on the target's platform can own raw legacy keys for that guild/direct chat.
    if (parsed.platform !== target.platform) continue
    const rawKey = routeIdOf(rawIdentityOf(parsed, target))
    const memoryPlan =
      memory && group.shares.memory
        ? await memory.planMigrate({ presetId, conversationId: rawKey }, { presetId, conversationId: sharedKey })
        : undefined
    const characterChatPlan =
      character && group.shares.characterMemory
        ? await character.planChatMigration(
            { conversationKey: rawKey, presetId },
            { conversationKey: sharedKey, presetId }
          )
        : undefined
    if (
      (memoryPlan && memoryPlan.conflicts.length > 0) ||
      characterChatPlan?.conflict ||
      ((memoryPlan?.sourceCount ?? 0) > 0 && (memoryPlan?.targetCount ?? 0) > 0)
    ) {
      hasConflicts = true
    }
    members.push({
      bot: botKey,
      platform: parsed.platform,
      selfId: parsed.selfId,
      rawConversationKey: rawKey,
      memoryPlan,
      characterChatPlan
    })
  }

  // Flag multi-bot overlap when 2+ member bots both hold legacy data before any migration has occurred.
  const botsWithData = members.filter(
    (item) => (item.memoryPlan?.sourceCount ?? 0) > 0 || item.characterChatPlan?.hasSource === true
  )
  if (botsWithData.length > 1) hasConflicts = true

  return {
    groupId: group.id,
    groupName: group.name || group.id,
    presetId,
    target,
    sharedConversationKey: sharedKey,
    members,
    hasConflicts
  }
}

/** Adopt one member bot's existing memories & character chat memory into the sharing group's canonical scope. */
export async function adoptGroupChatData(
  ctx: Context,
  group: SharingGroup,
  input: AdoptChatInput
): Promise<AdoptChatResult> {
  const parsed = parseBotKey(input.sourceBot)
  if (!parsed || !group.bots.includes(input.sourceBot)) {
    throw new Error(`Bot ${input.sourceBot} is not a member of sharing group ${group.id}`)
  }
  const presetId = input.presetId || group.preset || '*'
  const sharedKey = sharedConversationKey(group.id, input.target.kind, input.target.platform, input.target.id)
  const rawKey = routeIdOf(rawIdentityOf(parsed, input.target))
  const strategy = input.strategy ?? 'merge-keep-target'
  const removeSource = input.removeSource === true

  const memory = ctx.get('chatluna:memory')
  const character = ctx.get('chatluna:character')

  const memoryResult =
    memory && group.shares.memory
      ? await memory.migrateScope(
          { presetId, conversationId: rawKey },
          { presetId, conversationId: sharedKey },
          {
            strategy,
            removeSource,
            mapInput: (_entry, item) =>
              // Leave character chat memory (`chat_*`) to character.migrateChatMemory so its id is rewritten cleanly.
              item.id?.startsWith('chat_') ? { ...item, id: `chat_${encodeURIComponent(sharedKey)}` } : item
          }
        )
      : undefined

  const characterChatResult =
    character && group.shares.characterMemory
      ? await character.migrateChatMemory(
          { conversationKey: rawKey, presetId },
          { conversationKey: sharedKey, presetId },
          { strategy, removeSource }
        )
      : undefined

  return {
    groupId: group.id,
    sourceBot: input.sourceBot,
    sharedConversationKey: sharedKey,
    memory: memoryResult,
    characterChat: characterChatResult
  }
}

/** Preview merging linked user accounts' memories & character impressions into their canonical identity. */
export async function previewBindingAdoption(
  ctx: Context,
  binding: UserIdentityBinding,
  presetId: string
): Promise<PersonBindingPreview> {
  const memory = ctx.get('chatluna:memory')
  const character = ctx.get('chatluna:character')
  const canonical = { platform: binding.canonicalPlatform, userId: binding.canonicalUserId }
  const accounts: PersonBindingPreview['accounts'][number][] = []
  let hasConflicts = false

  for (const account of binding.accounts) {
    const memoryPlan = memory
      ? await memory.planMigrate(
          { presetId, platform: account.platform, userId: account.userId },
          { presetId, platform: canonical.platform, userId: canonical.userId }
        )
      : undefined
    const characterPersonPlan = character
      ? await character.planPersonMigration(
          { preset: presetId, platform: account.platform, userId: account.userId },
          { preset: presetId, platform: canonical.platform, userId: canonical.userId }
        )
      : undefined
    if (
      (memoryPlan && memoryPlan.conflicts.length > 0) ||
      characterPersonPlan?.profileConflict ||
      (characterPersonPlan?.cellConflictKeys.length ?? 0) > 0
    ) {
      hasConflicts = true
    }
    accounts.push({ account, memoryPlan, characterPersonPlan })
  }

  return {
    bindingId: binding.id,
    presetId,
    canonical,
    accounts,
    hasConflicts
  }
}

/** Migrate one linked account's memories, character impression, facts, and favor into the canonical person key. */
export async function adoptBindingData(
  ctx: Context,
  binding: UserIdentityBinding,
  input: AdoptBindingInput
): Promise<AdoptBindingResult> {
  const canonical = { platform: binding.canonicalPlatform, userId: binding.canonicalUserId }
  const strategy = input.strategy ?? 'merge-keep-target'
  const removeSource = input.removeSource === true
  const memory = ctx.get('chatluna:memory')
  const character = ctx.get('chatluna:character')

  const characterPerson = character
    ? await character.migratePerson(
        { preset: input.presetId, platform: input.sourceAccount.platform, userId: input.sourceAccount.userId },
        { preset: input.presetId, platform: canonical.platform, userId: canonical.userId },
        { strategy, removeSource }
      )
    : undefined

  const memoryResult = memory
    ? await memory.migrateScope(
        { presetId: input.presetId, platform: input.sourceAccount.platform, userId: input.sourceAccount.userId },
        { presetId: input.presetId, platform: canonical.platform, userId: canonical.userId },
        { strategy, removeSource }
      )
    : undefined

  return {
    bindingId: binding.id,
    sourceAccount: input.sourceAccount,
    canonical,
    memory: memoryResult,
    characterPerson
  }
}
