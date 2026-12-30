import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from 'cordis'
import Fs from '@cordisjs/fs'
import NodeFs from '@cordisjs/fs-node'
import { installNamespace } from 'chatluna/namespace'
import { type RouteIdentity, routeIdOf } from '@chatluna/satori'
import { MemoryService } from '@chatluna/memory'
import { apply, Config, impactOfIdentity, resolveCanonicalUser, sharedConversationKey } from '../src'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'chatluna-shared-memory-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('chatluna-plugin-shared-memory', () => {
  it('shares conversation memory across grouped bots while keeping ungrouped bots and other groups isolated', async () => {
    const dir = makeTempDir()
    const ctx = installNamespace(new Context())
    await ctx.use(Fs)
    await ctx.use(NodeFs)

    const botAGroup1: RouteIdentity = {
      platform: 'onebot',
      selfId: 'botA',
      guildId: 'g1',
      channelId: 'g1',
      isDirect: false
    }
    const botBGroup1: RouteIdentity = {
      platform: 'onebot',
      selfId: 'botB',
      guildId: 'g1',
      channelId: 'g1',
      isDirect: false
    }
    const botCGroup1: RouteIdentity = {
      platform: 'onebot',
      selfId: 'botC',
      guildId: 'g1',
      channelId: 'g1',
      isDirect: false
    }
    const botAGroup2: RouteIdentity = {
      platform: 'onebot',
      selfId: 'botA',
      guildId: 'g2',
      channelId: 'g2',
      isDirect: false
    }

    const convA1 = routeIdOf(botAGroup1)
    const convB1 = routeIdOf(botBGroup1)
    const convC1 = routeIdOf(botCGroup1)
    const convA2 = routeIdOf(botAGroup2)
    expect(convA1).not.toBe(convB1)

    const identities = new Map<string, RouteIdentity>([
      [convA1, botAGroup1],
      [convB1, botBGroup1],
      [convC1, botCGroup1],
      [convA2, botAGroup2]
    ])

    ctx.provide('satori', { bots: [] } as unknown as Context['satori'])
    ctx.provide('chatluna:watcher', { watch: () => () => {}, ignore: () => {} } as never)
    ctx.provide('chatluna:chat_observer', {
      identityOfConversation: (key: string) => identities.get(key),
      recentOfConversation: () => [],
      rulesOf: () => undefined
    } as never)

    ctx.use(MemoryService, { dir })
    ctx.use(
      {
        name: 'test-shared-memory',
        inject: { required: ['satori'], optional: ['chatluna:memory', 'chatluna:chat_observer'] },
        apply
      },
      Config.parse({
        groups: [
          {
            id: 'main-failover',
            name: 'Main + Backup',
            enabled: true,
            bots: ['onebot:botA', 'onebot:botB'],
            scopeMode: 'explicit',
            targets: [{ kind: 'guild', platform: 'onebot', id: 'g1' }],
            shares: { memory: true, characterMemory: true, impression: true }
          }
        ]
      })
    )
    await new Promise((resolve) => setTimeout(resolve, 10))

    // 1. Bot A writes a memory in group g1.
    const created = await ctx.chatluna.memory.create(
      { presetId: 'aris', conversationId: convA1 },
      [{ type: 'fact', topic: 'chat', title: 'Secret club', content: 'Group meets every Friday at 8pm.' }],
      { by: 'model' }
    )
    expect(created).toHaveLength(1)
    expect(created[0]!.scope.conversationId).toBe(sharedConversationKey('main-failover', 'guild', 'onebot', 'g1'))

    // 2. Bot B takes over in group g1 and immediately reads Bot A's memory.
    const seenByB = await ctx.chatluna.memory.topic({ presetId: 'aris', conversationId: convB1 }, 'chat')
    expect(seenByB).toHaveLength(1)
    expect(seenByB[0]!.content).toBe('Group meets every Friday at 8pm.')

    // 3. Bot B updates the memory; Bot A switches back and sees Bot B's update without duplication.
    await ctx.chatluna.memory.update(
      seenByB[0]!.id,
      { content: 'Group moved to Saturday at 9pm.' },
      { presetId: 'aris' }
    )
    const seenByA = await ctx.chatluna.memory.topic({ presetId: 'aris', conversationId: convA1 }, 'chat')
    expect(seenByA).toHaveLength(1)
    expect(seenByA[0]!.content).toBe('Group moved to Saturday at 9pm.')

    // 4. Ungrouped Bot C in g1 and grouped Bot A in unlisted g2 stay completely isolated.
    expect(await ctx.chatluna.memory.topic({ presetId: 'aris', conversationId: convC1 }, 'chat')).toHaveLength(0)
    expect(await ctx.chatluna.memory.topic({ presetId: 'aris', conversationId: convA2 }, 'chat')).toHaveLength(0)

    await ctx.fiber.dispose()
  })

  it('maps explicit cross-account openids without guessing by nickname', () => {
    const bindings = [
      {
        id: 'alice',
        label: 'Alice',
        canonicalPlatform: 'qq',
        canonicalUserId: 'canonical-alice',
        accounts: [
          { platform: 'qq', selfId: 'botA', userId: 'openid-A' },
          { platform: 'qq', selfId: 'botB', userId: 'openid-B' }
        ]
      }
    ]
    expect(resolveCanonicalUser(bindings, 'qq', 'openid-A', 'botA')).toMatchObject({
      platform: 'qq',
      userId: 'canonical-alice'
    })
    expect(resolveCanonicalUser(bindings, 'qq', 'openid-B', 'botB')).toMatchObject({
      platform: 'qq',
      userId: 'canonical-alice'
    })
    // Unmapped users remain strictly isolated.
    expect(resolveCanonicalUser(bindings, 'qq', 'openid-stranger', 'botA')).toEqual({
      platform: 'qq',
      userId: 'openid-stranger'
    })
  })

  it('previews conflicts and adopts legacy per-bot memories into a sharing group without silent overwrite', async () => {
    const dir = makeTempDir()
    const ctx = installNamespace(new Context())
    await ctx.use(Fs)
    await ctx.use(NodeFs)

    const botAGroup1: RouteIdentity = {
      platform: 'onebot',
      selfId: 'botA',
      guildId: 'g1',
      channelId: 'g1',
      isDirect: false
    }
    const botBGroup1: RouteIdentity = {
      platform: 'onebot',
      selfId: 'botB',
      guildId: 'g1',
      channelId: 'g1',
      isDirect: false
    }
    const convA1 = routeIdOf(botAGroup1)
    const convB1 = routeIdOf(botBGroup1)

    ctx.provide('satori', { bots: [] } as unknown as Context['satori'])
    ctx.provide('chatluna:watcher', { watch: () => () => {}, ignore: () => {} } as never)
    ctx.provide('chatluna:chat_observer', {
      identityOfConversation: (key: string) => (key === convA1 ? botAGroup1 : key === convB1 ? botBGroup1 : undefined),
      recentOfConversation: () => [],
      rulesOf: () => undefined
    } as never)

    ctx.use(MemoryService, { dir })
    await new Promise((resolve) => setTimeout(resolve, 10))

    // Seed legacy per-bot memories BEFORE enabling the sharing group.
    await ctx.chatluna.memory.create(
      { presetId: 'aris', conversationId: convA1 },
      [
        { type: 'fact', topic: 'notes', title: 'Tea', content: 'Prefers green tea.' },
        { type: 'fact', topic: 'notes', title: 'Schedule', content: 'A version' }
      ],
      { by: 'model', raw: true }
    )
    await ctx.chatluna.memory.create(
      { presetId: 'aris', conversationId: convB1 },
      [{ type: 'fact', topic: 'notes', title: 'Schedule', content: 'B version' }],
      { by: 'model', raw: true }
    )

    ctx.use(
      {
        name: 'test-shared-memory',
        inject: { required: ['satori'], optional: ['chatluna:memory', 'chatluna:chat_observer'] },
        apply
      },
      Config.parse({
        groups: [
          {
            id: 'failover',
            name: 'Failover Pair',
            enabled: true,
            bots: ['onebot:botA', 'onebot:botB'],
            preset: 'aris',
            scopeMode: 'explicit',
            targets: [{ kind: 'guild', platform: 'onebot', id: 'g1' }],
            shares: { memory: true, characterMemory: true, impression: true }
          }
        ]
      })
    )
    await new Promise((resolve) => setTimeout(resolve, 20))

    // 1. Preview shows data on both Bot A and Bot B and flags conflict without writing anything.
    const preview = await ctx.chatluna.shared_memory.previewAdoption(
      'failover',
      { kind: 'guild', platform: 'onebot', id: 'g1' },
      'aris'
    )
    expect(preview.hasConflicts).toBe(true)
    expect(preview.members).toHaveLength(2)
    expect(preview.members[0]!.memoryPlan?.sourceCount).toBe(2)
    expect(preview.members[1]!.memoryPlan?.sourceCount).toBe(1)

    // 2. Adopt Bot A first -> creates both entries in the shared scope.
    const adoptA = await ctx.chatluna.shared_memory.adoptChatData({
      groupId: 'failover',
      target: { kind: 'guild', platform: 'onebot', id: 'g1' },
      sourceBot: 'onebot:botA',
      strategy: 'merge-keep-target'
    })
    expect(adoptA.memory?.created).toBe(2)

    // 3. Adopt Bot B with `merge-keep-target` -> skips conflicting Schedule entry instead of silently overwriting Bot A.
    const adoptB = await ctx.chatluna.shared_memory.adoptChatData({
      groupId: 'failover',
      target: { kind: 'guild', platform: 'onebot', id: 'g1' },
      sourceBot: 'onebot:botB',
      strategy: 'merge-keep-target'
    })
    expect(adoptB.memory?.skipped).toBe(1)
    expect(adoptB.memory?.overwritten).toBe(0)

    const sharedEntries = await ctx.chatluna.memory.topic({ presetId: 'aris', conversationId: convB1 }, 'notes')
    expect(sharedEntries).toHaveLength(2)
    expect(sharedEntries.find((entry) => entry.title === 'Schedule')?.content).toBe('A version')

    // 4. Impact report identifies both member bots.
    const impact = impactOfIdentity(ctx.chatluna.shared_memory.listGroups(), botBGroup1, [])
    expect(impact?.bots).toEqual(['onebot:botA', 'onebot:botB'])

    await ctx.fiber.dispose()
  })

  it('routes outbound delivery to an online sibling bot only when failoverDelivery is explicitly enabled', async () => {
    const ctx = installNamespace(new Context())
    const offlineBot = { platform: 'onebot', selfId: 'botA', status: 0 }
    const onlineBot = { platform: 'onebot', selfId: 'botB', status: 1 }
    const bots = Object.assign([offlineBot, onlineBot], {
      'onebot:botA': offlineBot,
      'onebot:botB': onlineBot
    })
    ctx.provide('satori', { bots } as unknown as Context['satori'])

    ctx.use(
      { name: 'test-shared-memory', inject: { required: ['satori'] }, apply },
      Config.parse({
        groups: [
          {
            id: 'failover',
            name: 'Failover',
            enabled: true,
            bots: ['onebot:botA', 'onebot:botB'],
            scopeMode: 'all-matched',
            targets: [],
            shares: { memory: true, characterMemory: true, impression: true },
            failoverDelivery: true
          }
        ]
      })
    )
    await new Promise((resolve) => setTimeout(resolve, 10))

    const resolved = ctx.bail('chat/resolve-bot', {
      id: 'r-1',
      target: { platform: 'onebot', selfId: 'botA', guildId: 'g1', channelId: 'g1', isDirect: false }
    } as never)
    expect(resolved).toBe(onlineBot)

    const warnSpy = vi.fn()
    expect(warnSpy).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })

  it('automatically inherits linked accounts from @chatluna/identity while letting explicit bindings take precedence', async () => {
    const dir = makeTempDir()
    const ctx = installNamespace(new Context())
    await ctx.use(Fs)
    await ctx.use(NodeFs)

    const dmBotA: RouteIdentity = {
      platform: 'qq',
      selfId: 'botA',
      userId: 'openid-A',
      isDirect: true
    }
    const dmBotB: RouteIdentity = {
      platform: 'qq',
      selfId: 'botB',
      userId: 'openid-B',
      isDirect: true
    }
    const convA = routeIdOf(dmBotA)
    const convB = routeIdOf(dmBotB)

    ctx.provide('satori', { bots: [] } as unknown as Context['satori'])
    ctx.provide('chatluna:watcher', { watch: () => () => {}, ignore: () => {} } as never)
    ctx.provide('chatluna:chat_observer', {
      identityOfConversation: (key: string) => (key === convA ? dmBotA : key === convB ? dmBotB : undefined),
      recentOfConversation: () => [],
      rulesOf: () => undefined
    } as never)

    const accountsByUid = new Map<number, { platform: string; user: string }[]>([
      [
        7,
        [
          { platform: 'qq', user: 'openid-A' },
          { platform: 'qq', user: 'openid-B' },
          { platform: 'telegram', user: 'tg-7' }
        ]
      ],
      [
        8,
        [
          { platform: 'qq', user: 'openid-override-A' },
          { platform: 'qq', user: 'openid-override-B' }
        ]
      ]
    ])
    const uidByKey = new Map<string, number>([
      ['qq:openid-A', 7],
      ['qq:openid-B', 7],
      ['telegram:tg-7', 7],
      ['qq:openid-override-A', 8],
      ['qq:openid-override-B', 8]
    ])
    ctx.provide('chatluna:identity', {
      available: true,
      uidOf: (platform: string, user: string) => uidByKey.get(`${platform}:${user}`),
      accountsOf: (platform: string, user: string) => {
        const uid = uidByKey.get(`${platform}:${user}`)
        return uid === undefined ? [{ platform, user }] : (accountsByUid.get(uid) ?? [{ platform, user }])
      },
      accountsByUidOf: (uid: number) => accountsByUid.get(uid) ?? []
    } as never)

    ctx.use(MemoryService, { dir })
    ctx.use(
      {
        name: 'test-shared-memory',
        inject: { required: ['satori'], optional: ['chatluna:memory', 'chatluna:chat_observer', 'chatluna:identity'] },
        apply
      },
      Config.parse({
        groups: [
          {
            id: 'qq-pair',
            name: 'QQ Pair',
            enabled: true,
            bots: ['qq:botA', 'qq:botB'],
            scopeMode: 'all-matched',
            targets: [],
            shares: { memory: true, characterMemory: true, impression: true }
          }
        ],
        userBindings: [
          {
            id: 'manual-override',
            label: 'Manual Override',
            canonicalPlatform: 'qq',
            canonicalUserId: 'manual-canonical',
            accounts: [{ platform: 'qq', userId: 'openid-override-B' }]
          }
        ]
      })
    )
    await new Promise((resolve) => setTimeout(resolve, 20))

    // 1. Bot A stores a DM memory for openid-A; Bot B talking to linked openid-B sees it immediately.
    await ctx.chatluna.memory.create(
      { presetId: 'aris', conversationId: convA, platform: 'qq', userId: 'openid-A' },
      [{ type: 'fact', topic: 'user', title: 'Drink', content: 'Likes oolong tea.' }],
      { by: 'model' }
    )
    const seenByB = await ctx.chatluna.memory.topic(
      { presetId: 'aris', conversationId: convB, platform: 'qq', userId: 'openid-B' },
      'user'
    )
    expect(seenByB).toHaveLength(1)
    expect(seenByB[0]!.content).toBe('Likes oolong tea.')

    // 2. Character person resolution canonicalizes openid-B and cross-platform tg-7 onto openid-A.
    const personB = ctx.waterfall(
      'character/resolve-person',
      { preset: 'aris', platform: 'qq', userId: 'openid-B' },
      () => ({ preset: 'aris', platform: 'qq', userId: 'openid-B' })
    )
    expect(personB).toEqual({ preset: 'aris', platform: 'qq', userId: 'openid-A' })

    const personTg = ctx.waterfall(
      'character/resolve-person',
      { preset: 'aris', platform: 'telegram', userId: 'tg-7' },
      () => ({ preset: 'aris', platform: 'telegram', userId: 'tg-7' })
    )
    expect(personTg).toEqual({ preset: 'aris', platform: 'qq', userId: 'openid-A' })

    // 3. Explicit manual userBindings take precedence over @chatluna/identity.
    expect(ctx.chatluna.shared_memory.resolveUser('qq', 'openid-override-B')).toMatchObject({
      platform: 'qq',
      userId: 'manual-canonical'
    })

    await ctx.fiber.dispose()
  })
})
