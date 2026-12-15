import { Schema } from '@chatluna/schema'
import type { SharingGroup, UserIdentityBinding } from './types'
import en from './locales/en.yml'
import zh from './locales/zh.yml'

export const BOTS_SCHEMA_NAME = 'shared-memory:bots'

const TargetSchema = Schema.object({
  kind: Schema.union([Schema.const('guild' as const), Schema.const('direct' as const)]).default('guild'),
  platform: Schema.string().required(),
  id: Schema.string().required()
})

const GroupSchema = Schema.object({
  id: Schema.string().min(1).required(),
  name: Schema.string().default(''),
  enabled: Schema.boolean().default(true),
  bots: Schema.array(Schema.string().role('dynamic', { name: BOTS_SCHEMA_NAME })).default([]),
  preset: Schema.string().default(''),
  scopeMode: Schema.union([Schema.const('explicit' as const), Schema.const('all-matched' as const)]).default('explicit'),
  targets: Schema.array(TargetSchema).default([]),
  shares: Schema.object({
    memory: Schema.boolean().default(true),
    characterMemory: Schema.boolean().default(true),
    impression: Schema.boolean().default(true)
  }).default({ memory: true, characterMemory: true, impression: true }),
  failoverDelivery: Schema.boolean().default(false)
})

const LinkedAccountSchema = Schema.object({
  platform: Schema.string().min(1).required(),
  selfId: Schema.string().default(''),
  userId: Schema.string().min(1).required()
})

const UserBindingSchema = Schema.object({
  id: Schema.string().min(1).required(),
  label: Schema.string().default(''),
  canonicalPlatform: Schema.string().min(1).required(),
  canonicalUserId: Schema.string().min(1).required(),
  accounts: Schema.array(LinkedAccountSchema).default([])
})

export const Config = Schema.object({
  groups: Schema.array(GroupSchema).default([]),
  userBindings: Schema.array(UserBindingSchema).default([])
}).i18n({ zh: zh._config, en: en._config })

export type Config = {
  groups: SharingGroup[]
  userBindings: UserIdentityBinding[]
}
