import { Context, Service } from 'cordis'
import type { RouteIdentity } from '@chatluna/satori'
import type {} from '@chatluna/chat-observer'
import type {} from '@chatluna/identity'
import type {} from '@cordisjs/database'
import type { Binding, User } from 'koishi'
import type { Config } from './config'
import {
  bindingFromRow,
  BINDINGS_TABLE,
  extendSharedMemoryTables,
  groupFromRow,
  GROUPS_TABLE,
  rowFromBinding,
  rowFromGroup
} from './database'
import { registerSharedMemoryHooks } from './hooks'
import { adoptBindingData, adoptGroupChatData, previewBindingAdoption, previewGroupAdoption } from './migrate'
import { impactOfIdentity, resolveCanonicalUser } from './resolver'
import type {
  AdoptBindingInput,
  AdoptBindingResult,
  AdoptChatInput,
  AdoptChatResult,
  AdoptionPreview,
  PersonBindingPreview,
  SharingGroup,
  SharingImpact,
  SharingTarget,
  UserIdentityBinding
} from './types'

export default class SharedMemoryService extends Service {
  private readonly configGroups: readonly SharingGroup[]
  private readonly configBindings: readonly UserIdentityBinding[]
  private dbGroups: SharingGroup[] = []
  private dbBindings: UserIdentityBinding[] = []
  private identityBindings: UserIdentityBinding[] = []

  constructor(ctx: Context, config: Config) {
    super(ctx, 'chatluna:shared_memory')
    this.configGroups = (config.groups ?? []).map((group) => ({ ...group, source: 'config' }))
    this.configBindings = (config.userBindings ?? []).map((binding) => ({ ...binding, source: 'config' }))
    extendSharedMemoryTables(ctx)
    registerSharedMemoryHooks(ctx, {
      groups: () => this.listGroups(),
      userBindings: () => this.listUserBindings(),
      resolveUser: (platform, userId, selfId) => this.resolveUser(platform, userId, selfId),
      resolveIdentity: (conversationKey) => this.resolveIdentity(conversationKey)
    })
    ctx.inject(['chatluna:identity'], (scoped) => {
      const refresh = () => {
        void this.reloadIdentityBindings().catch(() => {})
      }
      refresh()
      scoped.on('chatluna/identity-change', refresh)
      scoped.effect(() => () => {
        if (this.identityBindings.length === 0) return
        this.identityBindings = []
        this.ctx.emit('shared-memory/change')
      })
    })
  }

  async [Service.init](): Promise<void> {
    await this.reloadFromDatabase()
  }

  async reloadFromDatabase(): Promise<void> {
    const db = this.ctx.get('database')
    if (!db) return
    const [groupRows, bindingRows] = await Promise.all([
      db.get(GROUPS_TABLE, {}).catch(() => []),
      db.get(BINDINGS_TABLE, {}).catch(() => [])
    ])
    this.dbGroups = groupRows.map(groupFromRow)
    this.dbBindings = bindingRows.map(bindingFromRow)
    await this.reloadIdentityBindings(false)
    this.ctx.emit('shared-memory/change')
  }

  async reloadIdentityBindings(emit = true): Promise<void> {
    const identity = this.ctx.get('chatluna:identity')
    const db = this.ctx.get('database')
    if (!identity || !db) {
      const changed = this.identityBindings.length > 0
      this.identityBindings = []
      if (emit && changed) this.ctx.emit('shared-memory/change')
      return
    }
    const [bindingRows, userRows] = await Promise.all([
      db.get('binding', {}).catch(() => [] as Binding[]),
      db.get('user', {}).catch(() => [] as User[])
    ])
    const namesByUid = new Map<number, string>()
    for (const user of userRows) {
      if (user.name?.trim()) namesByUid.set(user.id, user.name.trim())
    }
    const grouped = new Map<number, Binding[]>()
    for (const row of bindingRows) {
      const list = grouped.get(row.aid) ?? []
      list.push(row)
      grouped.set(row.aid, list)
    }
    const next: UserIdentityBinding[] = []
    for (const [aid, rows] of grouped) {
      if (rows.length < 2) continue
      rows.sort((a, b) => {
        const aPrimary = a.aid === a.bid ? 0 : 1
        const bPrimary = b.aid === b.bid ? 0 : 1
        if (aPrimary !== bPrimary) return aPrimary - bPrimary
        if (a.platform !== b.platform) return a.platform.localeCompare(b.platform)
        return a.pid.localeCompare(b.pid)
      })
      const primary = rows[0]
      if (!primary) continue
      const userName = namesByUid.get(aid)
      next.push({
        id: `identity-uid-${aid}`,
        label: userName ? `${userName} (UID #${aid})` : `UID #${aid}`,
        canonicalPlatform: primary.platform,
        canonicalUserId: primary.pid,
        accounts: rows.map((row) => ({ platform: row.platform, userId: row.pid })),
        source: 'identity'
      })
    }
    this.identityBindings = next
    if (emit) this.ctx.emit('shared-memory/change')
  }

  /** Merged groups: database-managed groups take precedence over same-id config groups. */
  listGroups(): readonly SharingGroup[] {
    const byId = new Map<string, SharingGroup>()
    for (const group of this.configGroups) byId.set(group.id, group)
    for (const group of this.dbGroups) byId.set(group.id, group)
    return [...byId.values()]
  }

  getGroup(id: string): SharingGroup | undefined {
    return this.listGroups().find((group) => group.id === id)
  }

  async saveGroup(group: SharingGroup): Promise<SharingGroup> {
    const db = this.ctx.get('database')
    if (!db) throw new Error('database service is unavailable; cannot save sharing group')
    const normalized: SharingGroup = {
      ...group,
      id: group.id.trim(),
      name: group.name.trim(),
      bots: [...new Set(group.bots.map((item) => item.trim()).filter(Boolean))],
      preset: group.preset?.trim() || undefined,
      source: 'database'
    }
    if (!normalized.id) throw new Error('Sharing group id is required.')
    await db.upsert(GROUPS_TABLE, [rowFromGroup(normalized)])
    this.dbGroups = [...this.dbGroups.filter((item) => item.id !== normalized.id), normalized]
    this.ctx.emit('shared-memory/change')
    return normalized
  }

  async deleteGroup(id: string): Promise<boolean> {
    const db = this.ctx.get('database')
    if (!db) throw new Error('database service is unavailable; cannot delete sharing group')
    const existed = this.dbGroups.some((item) => item.id === id)
    if (!existed) return false
    await db.remove(GROUPS_TABLE, { id })
    this.dbGroups = this.dbGroups.filter((item) => item.id !== id)
    this.ctx.emit('shared-memory/change')
    return true
  }

  /** Merged cross-account user identity bindings: database > config > auto-synced `@chatluna/identity`. */
  listUserBindings(): readonly UserIdentityBinding[] {
    const byId = new Map<string, UserIdentityBinding>()
    for (const binding of this.identityBindings) byId.set(binding.id, binding)
    for (const binding of this.configBindings) byId.set(binding.id, binding)
    for (const binding of this.dbBindings) byId.set(binding.id, binding)
    return [...byId.values()]
  }

  getUserBinding(id: string): UserIdentityBinding | undefined {
    return this.listUserBindings().find((item) => item.id === id)
  }

  async saveUserBinding(binding: UserIdentityBinding): Promise<UserIdentityBinding> {
    const db = this.ctx.get('database')
    if (!db) throw new Error('database service is unavailable; cannot save user binding')
    const normalized: UserIdentityBinding = {
      ...binding,
      id: binding.id.trim(),
      label: binding.label?.trim() || undefined,
      canonicalPlatform: binding.canonicalPlatform.trim(),
      canonicalUserId: binding.canonicalUserId.trim(),
      accounts: binding.accounts
        .map((account) => ({
          platform: account.platform.trim(),
          selfId: account.selfId?.trim() || undefined,
          userId: account.userId.trim()
        }))
        .filter((account) => account.platform !== '' && account.userId !== ''),
      source: 'database'
    }
    if (!normalized.id || !normalized.canonicalPlatform || !normalized.canonicalUserId) {
      throw new Error('User binding requires id, canonicalPlatform, and canonicalUserId.')
    }
    await db.upsert(BINDINGS_TABLE, [rowFromBinding(normalized)])
    this.dbBindings = [...this.dbBindings.filter((item) => item.id !== normalized.id), normalized]
    this.ctx.emit('shared-memory/change')
    return normalized
  }

  async deleteUserBinding(id: string): Promise<boolean> {
    const db = this.ctx.get('database')
    if (!db) throw new Error('database service is unavailable; cannot delete user binding')
    const existed = this.dbBindings.some((item) => item.id === id)
    if (!existed) return false
    await db.remove(BINDINGS_TABLE, { id })
    this.dbBindings = this.dbBindings.filter((item) => item.id !== id)
    this.ctx.emit('shared-memory/change')
    return true
  }

  resolveUser(platform: string, userId: string, selfId?: string) {
    const resolved = resolveCanonicalUser(this.listUserBindings(), platform, userId, selfId)
    if (resolved.binding) return resolved
    const identity = this.ctx.get('chatluna:identity')
    if (!identity) return resolved
    const uid = identity.uidOf(platform, userId)
    if (uid === undefined) return resolved
    const accounts = identity.accountsByUidOf(uid)
    const primary = accounts[0]
    if (accounts.length < 2 || !primary) return resolved
    const binding: UserIdentityBinding = {
      id: `identity-uid-${uid}`,
      label: `UID #${uid}`,
      canonicalPlatform: primary.platform,
      canonicalUserId: primary.user,
      accounts: accounts.map((account) => ({ platform: account.platform, userId: account.user })),
      source: 'identity'
    }
    return { platform: primary.platform, userId: primary.user, binding }
  }

  /** Inspect whether editing or clearing a conversation affects sibling bots in a sharing group. */
  impactOf(target: RouteIdentity | string): SharingImpact | undefined {
    const identity = typeof target === 'string' ? this.resolveIdentity(target) : target
    if (!identity) return undefined
    const bindings = this.listUserBindings()
    if (identity.isDirect && identity.userId) {
      const resolved = this.resolveUser(identity.platform, identity.userId, identity.selfId)
      if (resolved.binding && !bindings.some((item) => item.id === resolved.binding?.id)) {
        return impactOfIdentity(this.listGroups(), identity, [...bindings, resolved.binding])
      }
    }
    return impactOfIdentity(this.listGroups(), identity, bindings)
  }

  previewAdoption(groupId: string, target: SharingTarget, presetId?: string): Promise<AdoptionPreview> {
    const group = this.getGroup(groupId)
    if (!group) return Promise.reject(new Error(`Sharing group ${groupId} not found.`))
    return previewGroupAdoption(this.ctx, group, target, presetId)
  }

  adoptChatData(input: AdoptChatInput): Promise<AdoptChatResult> {
    const group = this.getGroup(input.groupId)
    if (!group) return Promise.reject(new Error(`Sharing group ${input.groupId} not found.`))
    return adoptGroupChatData(this.ctx, group, input)
  }

  previewBindingAdoption(bindingId: string, presetId: string): Promise<PersonBindingPreview> {
    const binding = this.getUserBinding(bindingId)
    if (!binding) return Promise.reject(new Error(`User binding ${bindingId} not found.`))
    return previewBindingAdoption(this.ctx, binding, presetId)
  }

  adoptBindingData(input: AdoptBindingInput): Promise<AdoptBindingResult> {
    const binding = this.getUserBinding(input.bindingId)
    if (!binding) return Promise.reject(new Error(`User binding ${input.bindingId} not found.`))
    return adoptBindingData(this.ctx, binding, input)
  }

  private resolveIdentity(conversationKey: string): RouteIdentity | undefined {
    return this.ctx.get('chatluna:chat_observer')?.identityOfConversation(conversationKey)
  }

  static override name = 'chatluna-shared-memory'
  static inject = {
    required: ['satori'],
    optional: [
      'chatluna:memory',
      'chatluna:character',
      'chat',
      'chatluna:chat_observer',
      'chatluna:identity',
      'database',
      'model'
    ]
  }
}

export type {} from 'chatluna/namespace'

declare module 'cordis' {
  interface Context {
    'chatluna:shared_memory': SharedMemoryService
  }
  interface Events {
    'shared-memory/change'(): void
  }
}
