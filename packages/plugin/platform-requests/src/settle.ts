import type { Context } from 'cordis'
import type { Bot } from '@satorijs/core'
import { isBotOnline } from '@chatluna/satori'
import type { PlatformRequest } from './types'

export type SettleResult =
  | { readonly ok: true; readonly requestId: string; readonly kind: PlatformRequest['kind']; readonly status: 'approved' | 'rejected' }
  | { readonly ok: false; readonly offline?: true; readonly message: string }

/** Always settles on the bot that received the request, never on the bot whose conversation reviews it. */
export async function settleRequest(
  ctx: Context,
  request: PlatformRequest,
  approve: boolean,
  comment = ''
): Promise<SettleResult> {
  const bot = ctx.satori.bots.find((item) => item.platform === request.platform && item.selfId === request.selfId)
  if (!bot || !isBotOnline(bot)) {
    return {
      ok: false,
      offline: true,
      message: `Bot ${request.platform}:${request.selfId} is offline; the request stays pending.`
    }
  }
  const trimmed = comment.trim()
  try {
    await executePlatformHandle(bot, request, approve, trimmed)
  } catch (error) {
    return {
      ok: false,
      message: `The platform refused the request (it may have expired or been handled): ${
        error instanceof Error ? error.message : String(error)
      }`
    }
  }
  await ctx.parallel('platform-requests/settled', request, approve, trimmed)
  return {
    ok: true,
    requestId: request.id,
    kind: request.kind,
    status: approve ? 'approved' : 'rejected'
  }
}

async function executePlatformHandle(
  bot: Bot,
  request: PlatformRequest,
  approve: boolean,
  comment: string
): Promise<void> {
  const note = comment || undefined
  if (request.kind === 'friend') return bot.handleFriendRequest(request.handle, approve, note)
  if (request.kind === 'guild-invite') return bot.handleGuildRequest(request.handle, approve, note)
  return bot.handleGuildMemberRequest(request.handle, approve, note)
}
