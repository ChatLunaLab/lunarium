import type { Context } from 'cordis'
import type {} from '@cordisjs/plugin-database'
import type { LinkedAccount, SharingGroup, SharingOptions, SharingTarget, UserIdentityBinding } from './types'

export const GROUPS_TABLE = 'chatluna_shared_memory_groups'
export const BINDINGS_TABLE = 'chatluna_shared_memory_bindings'

export interface SharedGroupRow {
  id: string
  name: string
  enabled: boolean
  bots: string[]
  preset: string
  scopeMode: 'explicit' | 'all-matched'
  targets: SharingTarget[]
  shares: SharingOptions
  failoverDelivery: boolean
  updatedAt: number
}

export interface SharedBindingRow {
  id: string
  label: string
  canonicalPlatform: string
  canonicalUserId: string
  accounts: LinkedAccount[]
  updatedAt: number
}

declare module '@cordisjs/plugin-database' {
  interface Tables {
    [GROUPS_TABLE]: SharedGroupRow
    [BINDINGS_TABLE]: SharedBindingRow
  }
}

export function extendSharedMemoryTables(ctx: Context): void {
  ctx.inject(['model'], (scoped) => {
    scoped.model.extend(
      GROUPS_TABLE,
      {
        id: 'string(128)',
        name: 'string(255)',
        enabled: 'boolean',
        bots: 'json',
        preset: 'string(255)',
        scopeMode: 'string(32)',
        targets: 'json',
        shares: 'json',
        failoverDelivery: 'boolean',
        updatedAt: 'double'
      },
      { primary: 'id' }
    )
    scoped.model.extend(
      BINDINGS_TABLE,
      {
        id: 'string(128)',
        label: 'string(255)',
        canonicalPlatform: 'string(64)',
        canonicalUserId: 'string(255)',
        accounts: 'json',
        updatedAt: 'double'
      },
      { primary: 'id' }
    )
  })
}

export function groupFromRow(row: SharedGroupRow): SharingGroup {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    bots: row.bots ?? [],
    preset: row.preset || undefined,
    scopeMode: row.scopeMode === 'all-matched' ? 'all-matched' : 'explicit',
    targets: row.targets ?? [],
    shares: {
      memory: row.shares?.memory ?? true,
      characterMemory: row.shares?.characterMemory ?? true,
      impression: row.shares?.impression ?? true
    },
    failoverDelivery: row.failoverDelivery === true,
    source: 'database'
  }
}

export function rowFromGroup(group: SharingGroup): SharedGroupRow {
  return {
    id: group.id,
    name: group.name,
    enabled: group.enabled,
    bots: [...group.bots],
    preset: group.preset ?? '',
    scopeMode: group.scopeMode,
    targets: [...group.targets],
    shares: { ...group.shares },
    failoverDelivery: group.failoverDelivery === true,
    updatedAt: Date.now()
  }
}

export function bindingFromRow(row: SharedBindingRow): UserIdentityBinding {
  return {
    id: row.id,
    label: row.label || undefined,
    canonicalPlatform: row.canonicalPlatform,
    canonicalUserId: row.canonicalUserId,
    accounts: row.accounts ?? [],
    source: 'database'
  }
}

export function rowFromBinding(binding: UserIdentityBinding): SharedBindingRow {
  return {
    id: binding.id,
    label: binding.label ?? '',
    canonicalPlatform: binding.canonicalPlatform,
    canonicalUserId: binding.canonicalUserId,
    accounts: [...binding.accounts],
    updatedAt: Date.now()
  }
}
