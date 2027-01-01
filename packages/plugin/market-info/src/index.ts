import { Context } from 'cordis'
import { Schema } from '@chatluna/schema'
import { detached, loggerOf } from '@chatluna/utils'
import type { Session } from 'koishi'
import type { MarketEntry } from '@chatluna/market'
import type {} from '@chatluna/market'
import type {} from '@cordisjs/timer'
import type {} from 'koishi'

const DEFAULT_POLL_MS = 30 * 60_000

export const name = 'chatluna-market-info'
export const inject = ['koishi', 'satori', 'chatluna:market']

interface Receiver {
  platform: string
  selfId: string
  channelId: string
  guildId?: string
}

const Receiver: Schema<Receiver> = Schema.object({
  platform: Schema.string().required().description('平台名称。'),
  selfId: Schema.string().required().description('机器人 ID。'),
  channelId: Schema.string().required().description('频道 ID。'),
  guildId: Schema.string().description('群组 ID。')
})

export interface Config {
  sources: string[]
  rules: Receiver[]
  showDeletion: boolean
  showPublisher: boolean
  showDescription: boolean
}

export const Config: Schema<Config> = Schema.object({
  sources: Schema.array(Schema.string()).default([]).description('监听的源名称，留空表示监听全部源。'),
  rules: Schema.array(Receiver).default([]).hidden(),
  showDeletion: Schema.boolean().default(false).description('是否推送被删除的插件。'),
  showPublisher: Schema.boolean().default(false).description('是否显示插件发布者。'),
  showDescription: Schema.boolean().default(false).description('是否显示插件描述。')
})

export async function apply(ctx: Context, config: Config) {
  let currentConfig = config
  ctx.fiber.on('update', (next: Config, reload) => {
    if (
      next.sources.length !== currentConfig.sources.length ||
      next.sources.some((source, index) => source !== currentConfig.sources[index])
    ) {
      return reload()
    }
    currentConfig = next
  })

  // Reading a snapshot warms the market service from disk (or starts its initial remote fetch).
  const initial = await ctx.chatluna.market.snapshot()
  if (!ctx.fiber.isLive) return
  // A cold cache leaves the first populated snapshot as the baseline; diffing against nothing would announce the whole catalog.
  let previous = initial.objects.length ? dictOf(initial.objects, currentConfig.sources) : undefined
  let lastRevision = !initial.loading && initial.objects.length ? initial.revision : -1

  ctx.on('chatluna/market-change', async () => {
    const { loading, objects, revision } = await ctx.chatluna.market.snapshot()
    if (!ctx.fiber.isLive || loading || revision <= lastRevision) return
    lastRevision = revision
    const current = dictOf(objects, currentConfig.sources)
    const diff = previous && diffOf(previous, current, currentConfig)
    previous = current
    if (!diff?.length) return
    const content = ['[插件市场更新]', ...diff].join('\n')
    loggerOf(ctx).info(content)
    detached(ctx, 'market-info broadcast', () => broadcast(ctx, currentConfig, content))
  })

  // @chatluna/market evicts its cache after idle periods and skips background refreshes while idle,
  // so schedule periodic non-forced refreshes at the market's TTL to keep subscriptions active.
  const pollMs = ctx.chatluna.market.config.ttl ?? DEFAULT_POLL_MS
  if (pollMs > 0) {
    ctx.inject(['std:timer'], (scope) => {
      scope.interval(() => {
        detached(scope, 'market-info refresh', () => scope.chatluna.market.refresh())
      }, pollMs)
    })
  }

  ctx
    .command('chatluna.market [name]', '插件市场信息', { owner: name })
    .alias('market')
    .usage('不带参数查看插件数量，带插件名查看详情。\n-r 订阅本频道的市场更新，-R 取消订阅，-f 立即刷新市场。')
    .option('receive', '-r', { authority: 3, value: true })
    .option('receive', '-R', { authority: 3, value: false })
    .option('refresh', '-f', { authority: 3 })
    .action(async ({ session, options }, target) => {
      if (!session) return
      const { receive, refresh } = options ?? {}
      if (typeof receive === 'boolean') return await subscribe(ctx, currentConfig, session, receive)
      if (refresh) {
        await ctx.chatluna.market.refresh(true)
        return '已请求刷新插件市场。'
      }
      const { objects } = await ctx.chatluna.market.snapshot()
      const entries = dictOf(objects, currentConfig.sources)
      if (!target) return `当前共有 ${Object.keys(entries).length} 个插件。`
      const entry = entries[target] ?? Object.values(entries).find((item) => item.shortname === target)
      if (!entry) return `未找到插件 ${target}。`
      return detailOf(entry)
    })
}

function dictOf(objects: readonly MarketEntry[], sources: readonly string[]): Record<string, MarketEntry> {
  const selected = sources.length
    ? objects.filter((entry) => entry.sources.some((source) => sources.includes(source)))
    : objects
  return Object.fromEntries(selected.map((entry) => [entry.package.name, entry]))
}

function diffOf(previous: Record<string, MarketEntry>, current: Record<string, MarketEntry>, config: Config): string[] {
  return Object.keys({ ...previous, ...current })
    .flatMap((pkgName) => {
      const before = previous[pkgName]?.package.version
      const after = current[pkgName]?.package.version
      if (before === after) return []
      const entry = current[pkgName]
      if (!before) return entry ? [addedOf(pkgName, entry, config)] : []
      if (after) return [`更新：${pkgName} (${before} → ${after})`]
      return config.showDeletion ? [`删除：${pkgName}`] : []
    })
    .sort()
}

function addedOf(pkgName: string, entry: MarketEntry, config: Config): string {
  let output = `新增：${pkgName}`
  const publisher = entry.package.maintainers?.[0]?.name
  if (config.showPublisher && publisher) output += ` (@${publisher})`
  if (config.showDescription) {
    const description = descriptionOf(entry)
    if (description) output += `\n  ${description}`
  }
  return output
}

function descriptionOf(entry: MarketEntry): string | undefined {
  const { description } = entry.manifest
  if (typeof description === 'string') return description
  return description?.['zh'] || description?.['en'] || entry.package.description
}

function detailOf(entry: MarketEntry): string {
  const lines = [`${entry.package.name} (${entry.package.version})`]
  const description = descriptionOf(entry)
  if (description) lines.push(description)
  const publisher = entry.package.maintainers?.[0]?.name
  if (publisher) lines.push(`发布者：@${publisher}`)
  lines.push(`来源：${entry.sources.join('、')}`)
  return lines.join('\n')
}

async function subscribe(ctx: Context, config: Config, session: Session, receive: boolean): Promise<string> {
  const { platform, selfId, channelId } = session
  const guildId = session.guildId || undefined
  if (!channelId) return '无法获取当前频道信息。'
  const index = config.rules.findIndex(
    (rule) =>
      rule.platform === platform &&
      rule.selfId === selfId &&
      rule.channelId === channelId &&
      (rule.guildId || undefined) === guildId
  )
  const subscribed = index >= 0
  if (receive === subscribed) return '未修改订阅信息。'
  const rules = receive
    ? [...config.rules, { platform, selfId, channelId, ...(guildId ? { guildId } : {}) }]
    : config.rules.filter((_, i) => i !== index)
  await ctx.fiber.update({ ...config, rules })
  return '已更新订阅信息。'
}

async function broadcast(ctx: Context, config: Config, content: string): Promise<void> {
  for (const rule of config.rules) {
    const bot = ctx.bots.find((bot) => bot.platform === rule.platform && bot.selfId === rule.selfId)
    if (!bot) continue
    try {
      await bot.sendMessage(rule.channelId, content, rule.guildId)
    } catch (error) {
      loggerOf(ctx).warn(
        'Failed to broadcast market update to %s:%s/%s: %s',
        rule.platform,
        rule.selfId,
        rule.channelId,
        String(error)
      )
    }
  }
}
