import type { Context } from 'cordis'
import { isBotOnline } from '@chatluna/satori'
import { Schema } from '@chatluna/schema'
import { defineTool } from '@chatluna/tool'
import { loggerOf } from '@chatluna/utils'
import type {} from '@chatluna/permission'
import type { PendingRequests } from './pending'
import { settleRequest } from './settle'
import zh from './locales/zh.yml'

export const HANDLE_REQUEST_TOOL = 'handle_request'

const HandleRequestArgs = Schema.object({
  requestId: Schema.string()
    .min(1)
    .required()
    .description('Short opaque internal requestId from the platform request notice.'),
  approve: Schema.boolean().required().description('True to approve the request, false to reject it.'),
  comment: Schema.string().description('Optional friend remark (when approving friend requests) or rejection reason.')
})

export function registerHandleRequestTool(ctx: Context, pending: PendingRequests): void {
  ctx.inject(['tools'], (scoped) => {
    if (scoped.tools.catalog().some((entry) => entry.definition.name === HANDLE_REQUEST_TOOL)) {
      loggerOf(scoped).warn(
        'tool %s is already registered (e.g. by another plugin); disable duplicate request handlers to avoid conflicts',
        HANDLE_REQUEST_TOOL
      )
      return
    }

    scoped.inject(['permissions'], (permCtx) => {
      permCtx.permissions.define(`tool:${HANDLE_REQUEST_TOOL}`, {
        description: zh.tools['handle_request']?.description ?? 'Approve or reject a pending platform request.',
        allow: 5,
        ask: 3
      })
    })

    scoped.tools.define(
      defineTool({
        name: HANDLE_REQUEST_TOOL,
        description:
          'Approve or reject a pending Satori platform request (friend request, group invitation, or group join application) using its internal requestId. Executes on the originating bot account that received the request.',
        locales: { zh: zh.tools['handle_request'] },
        args: HandleRequestArgs,
        traits: { effect: 'owner' },
        permission: () => ({ name: `tool:${HANDLE_REQUEST_TOOL}`, risk: 'dangerous' }),
        run: async (args) => {
          const request = pending.get(args.requestId)
          if (!request) {
            return {
              ok: false,
              message: `Request ${args.requestId} is not pending; it may have expired or been handled.`
            }
          }
          const bot = scoped.satori.bots.find(
            (item) => item.platform === request.platform && item.selfId === request.selfId
          )
          if (!bot || !isBotOnline(bot)) {
            return {
              ok: false,
              message: `Bot ${request.platform}:${request.selfId} is offline; the request stays pending.`
            }
          }
          // Peeking and claiming stay synchronous so exactly one caller can settle a request.
          pending.claim(args.requestId)
          scoped.emit('platform-requests/change')
          return settleRequest(scoped, request, args.approve, args.comment ?? '')
        }
      })
    )
  })
}
