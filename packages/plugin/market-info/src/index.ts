import { Context } from 'cordis'
import { Schema } from '@chatluna/schema'
import { detached, loggerOf } from '@chatluna/utils'
import type { Session } from 'koishi'
import type { MarketEntry } from '@chatluna/market'
import type {} from '@chatluna/market'
import type {} from 'koishi'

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
  // Reading a snapshot warms the market service, which is what starts its own refresh timer.
  const initial = await ctx.chatluna.market.snapshot()
  // A cold cache leaves the first populated snapshot as the baseline; diffing against nothing would announce the whole catalog.
  let previous = initial.objects.length ? dictOf(initial.objects, config.sources) : undefined

  ctx.on('chatluna/market-change', async () => {
    const { loading, objects } = await ctx.chatluna.market.snapshot()
    if (loading) return
    const current = dictOf(objects, config.sources)
    const diff = previous && diffOf(previous, current, config)
    previous = current
    if (!diff?.length) return
    const content = ['[插件市场更新]', ...diff].join('\n')
    loggerOf(ctx).info(content)
    detached(ctx, 'market-info broadcast', () => broadcast(ctx, config, content))
  })

  ctx
    .command('chatluna.market [name]', '插件市场信息')
    .alias('market')
    .usage('不带参数查看插件数量，带插件名查看详情。\n-r 订阅本频道的市场更新，-R 取消订阅，-f 立即刷新市场。')
    .option('receive', '-r', { authority: 3, value: true })
    .option('receive', '-R', { authority: 3, value: false })
    .option('refresh', '-f', { authority: 3 })
    .action(async ({ session, options }, name) => {
      if (!session) return
      const { receive, refresh } = options ?? {}
      if (typeof receive === 'boolean') return subscribe(ctx, config, session, receive)
      if (refresh) {
        await ctx.chatluna.market.refresh(true)
        return '已请求刷新插件市场。'
      }
      const { objects } = await ctx.chatluna.market.snapshot()
      const entries = dictOf(objects, config.sources)
      if (!name) return `当前共有 ${Object.keys(entries).length} 个插件。`
      const entry = entries[name] ?? Object.values(entries).find((item) => item.shortname === name)
      if (!entry) return `未找到插件 ${name}。`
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
    .flatMap((name) => {
      const before = previous[name]?.package.version
      const after = current[name]?.package.version
      if (before === after) return []
      const entry = current[name]
      if (!before) return entry ? [addedOf(name, entry, config)] : []
      if (after) return [`更新：${name} (${before} → ${after})`]
      return config.showDeletion ? [`删除：${name}`] : []
    })
    .sort()
}

function addedOf(name: string, entry: MarketEntry, config: Config): string {
  let output = `新增：${name}`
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

function subscribe(ctx: Context, config: Config, session: Session, receive: boolean): string {
  const { platform, selfId, channelId, guildId } = session
  if (!channelId) return '无法获取当前频道信息。'
  const index = config.rules.findIndex(
    (rule) =>
      rule.platform === platform && rule.selfId === selfId && rule.channelId === channelId && rule.guildId === guildId
  )
  const subscribed = index >= 0
  if (receive === subscribed) return '未修改订阅信息。'
  if (receive) {
    config.rules.push({ platform, selfId, channelId, ...(guildId ? { guildId } : {}) })
  } else {
    config.rules.splice(index, 1)
  }
  ctx.fiber.update(config)
  return '已更新订阅信息。'
}

async function broadcast(ctx: Context, config: Config, content: string): Promise<void> {
  for (const rule of config.rules) {
    const bot = ctx.bots.find((bot) => bot.platform === rule.platform && bot.selfId === rule.selfId)
    if (!bot) continue
    await bot.sendMessage(rule.channelId, content, rule.guildId)
  }
}
