import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from 'cordis'
import Timer from '@cordisjs/timer'
import { installNamespace } from 'chatluna/namespace'
import type { MarketEntry, MarketSnapshot } from '@chatluna/market'
import type { Session } from 'koishi'
import * as MarketInfo from '../src'

interface RegisteredCommand {
  name: string
  action?: (
    argv: { session?: Partial<Session>; options?: Record<string, unknown> },
    target?: string
  ) => Promise<string | undefined>
}

interface FakeBot {
  platform: string
  selfId: string
  sendMessage: ReturnType<typeof vi.fn>
}

const contexts: Context[] = []

function makeEntry(
  pkgName: string,
  version: string,
  options: {
    shortname?: string
    sources?: string[]
    description?: string | Record<string, string>
    publisher?: string
  } = {}
): MarketEntry {
  return {
    package: {
      name: pkgName,
      version,
      ...(typeof options.description === 'string' ? { description: options.description } : {}),
      ...(options.publisher ? { maintainers: [{ name: options.publisher }] } : {})
    },
    shortname: options.shortname ?? pkgName.replace(/^chatluna-plugin-/, ''),
    manifest: {
      ...(options.description ? { description: options.description } : {})
    },
    verified: false,
    sources: options.sources ?? ['chatluna']
  }
}

async function setupPlugin(options: {
  initialSnapshot: MarketSnapshot
  config?: Partial<MarketInfo.Config>
  ttl?: number
  bots?: FakeBot[]
}) {
  const ctx = installNamespace(new Context())
  await ctx.use(Timer)

  let snapshotState = options.initialSnapshot
  const refresh = vi.fn(async (_forced?: boolean) => {})
  const snapshot = vi.fn(async () => snapshotState)
  const commands = new Map<string, RegisteredCommand>()
  const bots = options.bots ?? []

  const registerCommand = (cmdName: string) => {
    const record: RegisteredCommand = { name: cmdName }
    commands.set(cmdName, record)
    const builder = {
      alias: () => builder,
      usage: () => builder,
      option: () => builder,
      action: (fn: RegisteredCommand['action']) => {
        record.action = fn
        return builder
      }
    }
    return builder
  }

  ctx.provide('koishi', {})
  ctx.provide('satori', {})
  ctx.provide('chatluna:market', {
    config: { ttl: options.ttl ?? 0 },
    snapshot,
    refresh
  } as unknown as Context['chatluna:market'])

  Object.defineProperty(ctx, 'command', {
    value: registerCommand,
    configurable: true
  })
  Object.defineProperty(ctx, 'bots', {
    value: bots,
    configurable: true
  })

  const commits: MarketInfo.Config[] = []
  const fiber = ctx.use(
    MarketInfo,
    MarketInfo.Config({
      sources: [],
      rules: [],
      showDeletion: false,
      showPublisher: false,
      showDescription: false,
      ...options.config
    }),
    {
      commit(next: MarketInfo.Config) {
        commits.push(next)
      }
    }
  )
  await fiber
  contexts.push(ctx)

  return {
    ctx,
    fiber,
    commands,
    commits,
    snapshot,
    refresh,
    setSnapshot(next: MarketSnapshot) {
      snapshotState = next
    }
  }
}

afterEach(async () => {
  vi.useRealTimers()
  while (contexts.length) {
    await contexts.pop()!.fiber.dispose()
  }
})

describe('chatluna-plugin-market-info', () => {
  it('supports async snapshot queries by package name and shortname plus forced refresh', async () => {
    const entry = makeEntry('chatluna-plugin-demo', '1.2.3', {
      shortname: 'demo',
      sources: ['chatluna', 'cordis'],
      description: { zh: '演示插件', en: 'Demo plugin' },
      publisher: 'dingyi'
    })
    const { commands, refresh } = await setupPlugin({
      initialSnapshot: {
        revision: 1,
        at: Date.now(),
        loading: false,
        objects: [entry],
        categories: [],
        sources: []
      }
    })

    const cmd = commands.get('chatluna.market [name]')
    expect(cmd?.action).toBeTypeOf('function')

    const session = { platform: 'onebot', selfId: 'bot1', channelId: 'ch1' }
    expect(await cmd!.action!({ session, options: {} })).toBe('当前共有 1 个插件。')
    expect(await cmd!.action!({ session, options: {} }, 'demo')).toBe(
      ['chatluna-plugin-demo (1.2.3)', '演示插件', '发布者：@dingyi', '来源：chatluna、cordis'].join('\n')
    )
    expect(await cmd!.action!({ session, options: {} }, 'missing')).toBe('未找到插件 missing。')
    expect(await cmd!.action!({ session, options: { refresh: true } })).toBe('已请求刷新插件市场。')
    expect(refresh).toHaveBeenCalledWith(true)
  })

  it('uses the first populated snapshot after cold start as baseline and diffs subsequent changes once per revision', async () => {
    const bot1: FakeBot = {
      platform: 'onebot',
      selfId: 'bot1',
      sendMessage: vi.fn(async () => {
        throw new Error('network error')
      })
    }
    const bot2: FakeBot = {
      platform: 'discord',
      selfId: 'bot2',
      sendMessage: vi.fn(async () => [])
    }

    const { ctx, setSnapshot } = await setupPlugin({
      initialSnapshot: {
        revision: 1,
        at: 0,
        loading: true,
        objects: [],
        categories: [],
        sources: []
      },
      config: {
        sources: ['chatluna'],
        rules: [
          { platform: 'onebot', selfId: 'bot1', channelId: 'c1', guildId: 'g1' },
          { platform: 'discord', selfId: 'bot2', channelId: 'c2' }
        ],
        showDeletion: true,
        showPublisher: true,
        showDescription: true
      },
      bots: [bot1, bot2]
    })

    // First populated snapshot establishes baseline without broadcasting.
    setSnapshot({
      revision: 2,
      at: Date.now(),
      loading: false,
      objects: [
        makeEntry('chatluna-plugin-a', '1.0.0', { sources: ['chatluna'] }),
        makeEntry('chatluna-plugin-b', '1.0.0', { sources: ['chatluna'] }),
        makeEntry('other-plugin', '1.0.0', { sources: ['koishi'] })
      ],
      categories: [],
      sources: []
    })
    await ctx.parallel('chatluna/market-change')
    expect(bot1.sendMessage).not.toHaveBeenCalled()
    expect(bot2.sendMessage).not.toHaveBeenCalled()

    // Loading snapshots are ignored.
    setSnapshot({
      revision: 3,
      at: Date.now(),
      loading: true,
      objects: [],
      categories: [],
      sources: []
    })
    await ctx.parallel('chatluna/market-change')
    expect(bot2.sendMessage).not.toHaveBeenCalled()

    // Real diff: a updated, b deleted, c added, koishi plugin ignored.
    setSnapshot({
      revision: 4,
      at: Date.now(),
      loading: false,
      objects: [
        makeEntry('chatluna-plugin-a', '1.1.0', { sources: ['chatluna'] }),
        makeEntry('chatluna-plugin-c', '0.1.0', {
          sources: ['chatluna'],
          publisher: 'alice',
          description: { zh: '新插件' }
        }),
        makeEntry('other-plugin', '2.0.0', { sources: ['koishi'] })
      ],
      categories: [],
      sources: []
    })

    // Fire twice concurrently for the same revision; should broadcast only once.
    await Promise.all([ctx.parallel('chatluna/market-change'), ctx.parallel('chatluna/market-change')])
    await vi.waitFor(() => {
      expect(bot2.sendMessage).toHaveBeenCalledTimes(1)
    })
    expect(bot1.sendMessage).toHaveBeenCalledTimes(1)
    expect(bot2.sendMessage).toHaveBeenCalledWith(
      'c2',
      [
        '[插件市场更新]',
        '删除：chatluna-plugin-b',
        '新增：chatluna-plugin-c (@alice)\n  新插件',
        '更新：chatluna-plugin-a (1.0.0 → 1.1.0)'
      ].join('\n'),
      undefined
    )
  })

  it('subscribes and unsubscribes in-place via fiber.update without losing baseline', async () => {
    const bot: FakeBot = {
      platform: 'onebot',
      selfId: 'bot1',
      sendMessage: vi.fn(async () => [])
    }

    const { ctx, commands, commits, setSnapshot } = await setupPlugin({
      initialSnapshot: {
        revision: 1,
        at: Date.now(),
        loading: false,
        objects: [makeEntry('chatluna-plugin-a', '1.0.0')],
        categories: [],
        sources: []
      },
      bots: [bot]
    })

    const cmd = commands.get('chatluna.market [name]')!
    const session = { platform: 'onebot', selfId: 'bot1', channelId: 'ch1', guildId: '' }

    expect(await cmd.action!({ session, options: { receive: true } })).toBe('已更新订阅信息。')
    expect(commits).toHaveLength(1)
    expect(commits[0]?.rules).toEqual([{ platform: 'onebot', selfId: 'bot1', channelId: 'ch1' }])

    // Duplicate subscribe reports unchanged even with empty guildId.
    expect(await cmd.action!({ session, options: { receive: true } })).toBe('未修改订阅信息。')

    // Subsequent market change broadcasts to newly subscribed channel without losing initial baseline.
    setSnapshot({
      revision: 2,
      at: Date.now(),
      loading: false,
      objects: [makeEntry('chatluna-plugin-a', '1.0.1')],
      categories: [],
      sources: []
    })
    await ctx.parallel('chatluna/market-change')
    await vi.waitFor(() => {
      expect(bot.sendMessage).toHaveBeenCalledTimes(1)
    })
    expect(bot.sendMessage).toHaveBeenCalledWith(
      'ch1',
      '[插件市场更新]\n更新：chatluna-plugin-a (1.0.0 → 1.0.1)',
      undefined
    )

    // Unsubscribe removes the rule.
    expect(await cmd.action!({ session, options: { receive: false } })).toBe('已更新订阅信息。')
    expect(commits).toHaveLength(2)
    expect(commits[1]?.rules).toEqual([])
  })

  it('schedules periodic non-forced refreshes using std:timer at market TTL', async () => {
    vi.useFakeTimers()
    const { refresh } = await setupPlugin({
      initialSnapshot: {
        revision: 1,
        at: Date.now(),
        loading: false,
        objects: [],
        categories: [],
        sources: []
      },
      ttl: 60_000
    })

    await vi.advanceTimersByTimeAsync(60_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith()
  })
})
