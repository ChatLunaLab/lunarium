import { Schema } from '@chatluna/schema'
import type { PlatformRequest, PlatformRequestAction, PlatformRequestKind } from './types'
import en from './locales/en.yml'
import zh from './locales/zh.yml'

export const ANY_BOT = '*'
export const OWNER_DESTINATION = 'owner'
export const BOT_SCHEMA_NAME = 'platform-requests:bot'
export const DESTINATION_SCHEMA_NAME = 'platform-requests:destination'

export const ALL_KINDS: readonly PlatformRequestKind[] = ['friend', 'guild-invite', 'guild-member']

export interface LegacyDestinationsConfig {
  friend?: string
  guildInvite?: string
  guildMember?: string
}

export interface RequestRule {
  /** Target bot key (`platform:selfId`) or `*` for any bot. */
  bot: string
  /** Request kinds matched by this rule. */
  kinds: PlatformRequestKind[]
  /** How to handle matching requests: wake an AI agent session, or immediately approve/reject/ignore. */
  action: PlatformRequestAction
  /** Review destination route key or `owner` (used when `action === 'agent'`). */
  destination: string
  /** Optional remark / rejection reason (used when `action` is `approve` or `reject`). */
  comment: string
  /** Optional substring or `/regex/` filter against the applicant's verification comment. */
  matchComment: string
}

export interface Config {
  rules: RequestRule[]
  notifyOnFailure: boolean
  /** Legacy three-field config migrated automatically into fallback `*` rules at runtime. */
  destinations?: LegacyDestinationsConfig
}

const KindSchema: Schema<PlatformRequestKind> = Schema.union([
  Schema.const('friend' as const),
  Schema.const('guild-invite' as const),
  Schema.const('guild-member' as const)
])

const RuleSchema: Schema<RequestRule> = Schema.object({
  bot: Schema.string().role('dynamic', { name: BOT_SCHEMA_NAME }).default(ANY_BOT),
  kinds: Schema.array(KindSchema).role('checkbox').default([...ALL_KINDS]),
  action: Schema.union([
    Schema.const('agent' as const),
    Schema.const('approve' as const),
    Schema.const('reject' as const),
    Schema.const('ignore' as const)
  ]).default('agent'),
  destination: Schema.string().role('dynamic', { name: DESTINATION_SCHEMA_NAME }).default(OWNER_DESTINATION),
  comment: Schema.string().default(''),
  matchComment: Schema.string().default('')
})

export const Config: Schema<Config> = Schema.object({
  rules: Schema.array(RuleSchema).default([]),
  notifyOnFailure: Schema.boolean().default(true),
  destinations: Schema.object({
    friend: Schema.string().default(''),
    guildInvite: Schema.string().default(''),
    guildMember: Schema.string().default('')
  }).hidden()
}).i18n({ zh: zh._config, en: en._config })

const LEGACY_FIELDS: readonly (readonly [keyof LegacyDestinationsConfig, PlatformRequestKind])[] = [
  ['friend', 'friend'],
  ['guildInvite', 'guild-invite'],
  ['guildMember', 'guild-member']
]

/** Combine explicit per-bot rules with any legacy `destinations` fields converted into fallback `*` rules. */
export function effectiveRules(config: Config): readonly RequestRule[] {
  const migrated: RequestRule[] = []
  if (config.destinations) {
    const byDestination = new Map<string, PlatformRequestKind[]>()
    for (const [field, kind] of LEGACY_FIELDS) {
      const dest = config.destinations[field]?.trim()
      if (!dest) continue
      const list = byDestination.get(dest) ?? []
      list.push(kind)
      byDestination.set(dest, list)
    }
    for (const [destination, kinds] of byDestination) {
      migrated.push({
        bot: ANY_BOT,
        kinds,
        action: 'agent',
        destination,
        comment: '',
        matchComment: ''
      })
    }
  }
  return [...config.rules, ...migrated]
}

/** Match specific bot rules (`platform:selfId`) before `*` fallback rules. */
export function matchRule(rules: readonly RequestRule[], request: PlatformRequest): RequestRule | undefined {
  const botKey = `${request.platform}:${request.selfId}`
  const specific = rules.find((rule) => rule.bot === botKey && ruleMatchesRequest(rule, request))
  if (specific !== undefined) return specific
  return rules.find((rule) => (rule.bot === ANY_BOT || rule.bot === '') && ruleMatchesRequest(rule, request))
}

function ruleMatchesRequest(rule: RequestRule, request: PlatformRequest): boolean {
  if (!rule.kinds.includes(request.kind)) return false
  const filter = rule.matchComment.trim()
  if (filter === '') return true
  if (filter.length >= 2 && filter.startsWith('/') && filter.endsWith('/')) {
    try {
      return new RegExp(filter.slice(1, -1), 'i').test(request.comment)
    } catch {
      return false
    }
  }
  return request.comment.toLowerCase().includes(filter.toLowerCase())
}

/** Backward-compatible helper returning the resolved destination for a request when matched by an `agent` rule. */
export function destinationOf(config: Config, request: PlatformRequest): string {
  const rule = matchRule(effectiveRules(config), request)
  return rule?.action === 'agent' ? rule.destination : ''
}
