import type { Context } from 'cordis'
import type { Session } from '@satorijs/core'
import { normalizePlatformRequest } from '@chatluna/satori'
import { loggerOf } from '@chatluna/utils'
import { type Config, effectiveRules, matchRule, type RequestRule } from './config'
import type { PendingRequests } from './pending'
import { settleRequest } from './settle'
import type { PlatformRequestDecision, PlatformRequestKind } from './types'
import { wakeRequest } from './wake'

const REQUEST_EVENTS: readonly (readonly [
  'friend-request' | 'guild-request' | 'guild-member-request',
  PlatformRequestKind
])[] = [
  ['friend-request', 'friend'],
  ['guild-request', 'guild-invite'],
  ['guild-member-request', 'guild-member']
]

export function registerRequestCapture(
  ctx: Context,
  config: Config,
  pending: PendingRequests,
  getRules: () => readonly RequestRule[] = () => effectiveRules(config)
): void {
  for (const [event, kind] of REQUEST_EVENTS) {
    ctx.on(event, async (session: Session) => {
      if (!session.messageId) {
        loggerOf(ctx).warn('ignoring %s on %s:%s without a request handle', event, session.platform, session.selfId)
        return
      }
      const info = normalizePlatformRequest(ctx, session, {
        kind,
        userId: session.userId || '',
        username: session.event?.user?.name ?? session.author?.name ?? '',
        operatorId: session.operatorId ?? '',
        guildId: session.guildId ?? '',
        channelId: session.channelId ?? '',
        comment: session.content ?? ''
      })
      const request = pending.add({
        ...info,
        platform: session.platform,
        selfId: session.selfId,
        handle: session.messageId,
        userId: info.userId ?? '',
        username: info.username ?? '',
        operatorId: info.operatorId ?? '',
        guildId: info.guildId ?? '',
        channelId: info.channelId ?? '',
        comment: info.comment ?? ''
      })
      ctx.emit('platform-requests/change')

      const hookDecision = await ctx.serial('platform-requests/before-handle', request)
      const decision = hookDecision ?? decisionOfRule(matchRule(getRules(), request))
      if (!decision || decision.action === 'ignore') return

      if (decision.action === 'approve' || decision.action === 'reject') {
        pending.claim(request.id)
        ctx.emit('platform-requests/change')
        const result = await settleRequest(ctx, request, decision.action === 'approve', decision.comment ?? '')
        if (!result.ok) {
          loggerOf(ctx).warn(
            'request %s (%s): auto-%s failed: %s',
            request.id,
            request.kind,
            decision.action,
            result.message
          )
        }
        return
      }

      if (decision.action !== 'agent' || !decision.destination) return
      await wakeRequest(ctx, config, request, decision.destination)
    })
  }
}

function decisionOfRule(rule: ReturnType<typeof matchRule>): PlatformRequestDecision | undefined {
  if (!rule) return undefined
  if (rule.action === 'ignore') return { action: 'ignore' }
  if (rule.action === 'approve' || rule.action === 'reject') {
    return { action: rule.action, comment: rule.comment }
  }
  return { action: 'agent', destination: rule.destination }
}
