import { randomUUID } from 'node:crypto'
import { Context, Service } from 'cordis'
import { isBotOnline } from '@chatluna/satori'
import type {} from '@cordisjs/database'
import { type Config, effectiveRules, type RequestRule } from './config'
import {
  extendRequestRulesTable,
  REQUEST_RULES_TABLE,
  rowFromRule,
  ruleFromRow,
  type SavedRequestRule
} from './database'
import type { PendingRequests } from './pending'
import { type DestinationOption, listDestinationOptions } from './schemas'
import { settleRequest, type SettleResult } from './settle'
import type { PlatformRequest } from './types'

export default class PlatformRequestsService extends Service {
  private readonly configRules: readonly SavedRequestRule[]
  private dbRules: SavedRequestRule[] = []

  constructor(
    ctx: Context,
    private readonly config: Config,
    private readonly pending: PendingRequests
  ) {
    super(ctx, 'chatluna:platform_requests')
    this.configRules = effectiveRules(config).map((rule, index) => ({
      ...rule,
      id: `config-${index + 1}`,
      source: 'config'
    }))
    extendRequestRulesTable(ctx)
  }

  async [Service.init](): Promise<void> {
    await this.reloadRules()
  }

  async reloadRules(): Promise<void> {
    const db = this.ctx.get('database')
    if (!db) return
    const rows = await db.get(REQUEST_RULES_TABLE, {}).catch(() => [])
    this.dbRules = rows.map(ruleFromRow)
    this.ctx.emit('platform-requests/change')
  }

  /** All active rules: database-managed rules evaluate before static config rules. */
  listRules(): readonly SavedRequestRule[] {
    return [...this.dbRules, ...this.configRules]
  }

  async saveRule(input: RequestRule & { id?: string | undefined }): Promise<SavedRequestRule> {
    const db = this.ctx.get('database')
    if (!db) throw new Error('database service is unavailable; cannot save request rule')
    const id = input.id?.trim() || `rule_${randomUUID().slice(0, 8)}`
    const normalized: SavedRequestRule = {
      id,
      bot: input.bot.trim() || '*',
      kinds: [...new Set(input.kinds)],
      action: input.action,
      destination: input.destination.trim(),
      comment: input.comment.trim(),
      matchComment: input.matchComment.trim(),
      source: 'database'
    }
    await db.upsert(REQUEST_RULES_TABLE, [rowFromRule(normalized)])
    this.dbRules = [...this.dbRules.filter((item) => item.id !== id), normalized]
    this.ctx.emit('platform-requests/change')
    return normalized
  }

  async deleteRule(id: string): Promise<boolean> {
    const db = this.ctx.get('database')
    if (!db) throw new Error('database service is unavailable; cannot delete request rule')
    if (!this.dbRules.some((item) => item.id === id)) return false
    await db.remove(REQUEST_RULES_TABLE, { id })
    this.dbRules = this.dbRules.filter((item) => item.id !== id)
    this.ctx.emit('platform-requests/change')
    return true
  }

  listPending(): readonly PlatformRequest[] {
    return this.pending.list()
  }

  /** Approve or reject a pending request synchronously claiming it before calling the originating bot. */
  async handle(requestId: string, approve: boolean, comment = ''): Promise<SettleResult> {
    const request = this.pending.get(requestId)
    if (!request) {
      return {
        ok: false,
        message: `Request ${requestId} is not pending; it may have expired or been handled.`
      }
    }
    const bot = this.ctx.satori.bots.find(
      (item) => item.platform === request.platform && item.selfId === request.selfId
    )
    if (!bot || !isBotOnline(bot)) {
      return {
        ok: false,
        offline: true,
        message: `Bot ${request.platform}:${request.selfId} is offline; the request stays pending.`
      }
    }
    this.pending.claim(requestId)
    this.ctx.emit('platform-requests/change')
    return settleRequest(this.ctx, request, approve, comment)
  }

  listDestinationOptions(botFilter?: string): Promise<readonly DestinationOption[]> {
    return listDestinationOptions(this.ctx, botFilter)
  }

  get notifyOnFailure(): boolean {
    return this.config.notifyOnFailure
  }

  static override name = 'chatluna-platform-requests-service'
  static inject = { required: ['satori'], optional: ['chat', 'permissions', 'chatluna:routing', 'database', 'model'] }
}

export type {} from 'chatluna/namespace'

declare module 'cordis' {
  interface Context {
    'chatluna:platform_requests': PlatformRequestsService
  }
  interface Events {
    'platform-requests/change'(): void
  }
}
