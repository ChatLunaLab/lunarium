import type { Context } from 'cordis'
import type {} from '@cordisjs/plugin-database'
import type { RequestRule } from './config'
import type { PlatformRequestAction, PlatformRequestKind } from './types'

export const REQUEST_RULES_TABLE = 'chatluna_platform_requests_rules'

export interface SavedRequestRule extends RequestRule {
  readonly id: string
  readonly source: 'config' | 'database'
}

export interface RequestRuleRow {
  id: string
  bot: string
  kinds: PlatformRequestKind[]
  action: PlatformRequestAction
  destination: string
  comment: string
  matchComment: string
  updatedAt: number
}

declare module '@cordisjs/plugin-database' {
  interface Tables {
    [REQUEST_RULES_TABLE]: RequestRuleRow
  }
}

export function extendRequestRulesTable(ctx: Context): void {
  ctx.inject(['model'], (scoped) => {
    scoped.model.extend(
      REQUEST_RULES_TABLE,
      {
        id: 'string(128)',
        bot: 'string(128)',
        kinds: 'json',
        action: 'string(32)',
        destination: 'string(255)',
        comment: 'string(255)',
        matchComment: 'string(255)',
        updatedAt: 'double'
      },
      { primary: 'id' }
    )
  })
}

export function ruleFromRow(row: RequestRuleRow): SavedRequestRule {
  return {
    id: row.id,
    bot: row.bot || '*',
    kinds: Array.isArray(row.kinds) ? row.kinds : [],
    action: row.action,
    destination: row.destination || '',
    comment: row.comment || '',
    matchComment: row.matchComment || '',
    source: 'database'
  }
}

export function rowFromRule(rule: Omit<SavedRequestRule, 'source'>): RequestRuleRow {
  return {
    id: rule.id,
    bot: rule.bot,
    kinds: [...rule.kinds],
    action: rule.action,
    destination: rule.destination,
    comment: rule.comment,
    matchComment: rule.matchComment,
    updatedAt: Date.now()
  }
}
