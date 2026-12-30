import { Schema } from '@chatluna/schema'
import { Bot, type Context, HTTP, type Http, type Universal } from '@satorijs/core'
import { decodeMessage } from './decode'
import { ClawBotInternal } from './internal'
import { ClawBotMessageEncoder } from './message'
import { ClawBotPolling } from './polling'
import { readState, stateFile, writeState } from './state'
import { MessageKind, MessageState, type ClawBotMessage } from './types'
import zh from './locales/zh.yml'
import en from './locales/en.yml'

const DEFAULT_ENDPOINT = 'https://ilinkai.weixin.qq.com'
/** `Universal.Channel.Type.DIRECT`; the enum is declared const, which this build cannot reference. */
const DIRECT = 1

export interface ClawBotConfig extends Http.Config {
  selfId: string
  token: string
  /** How long one `getupdates` long poll may wait, in seconds. */
  pollTimeout: number
  /** How long to wait before polling again after a failure, in seconds. */
  retryInterval: number
}

export class ClawBot extends Bot<Context, ClawBotConfig> {
  static override readonly name = 'chatluna-plugin-adapter-clawbot'
  static override readonly inject = ['satori', 'std:http']
  static readonly Config: Schema<ClawBotConfig> = Schema.intersect([
    Schema.object({
      selfId: Schema.string().required(),
      token: Schema.string().role('secret').required(),
      baseUrl: Schema.string().role('link').default(DEFAULT_ENDPOINT),
      pollTimeout: Schema.number().min(0).default(35),
      retryInterval: Schema.number().min(0).default(5)
    }).i18n({ zh: zh._config, en: en._config }),
    // Headers, timeout, keep-alive and proxy come from the host's own http client config.
    HTTP.Config
  ])

  static override MessageEncoder = ClawBotMessageEncoder

  override readonly internal: ClawBotInternal
  /** Sending needs the token the channel issued with that user's latest message. */
  readonly contexts = new Map<string, string>()
  /** The `getupdates` cursor; a restart resumes from here without another scan. */
  cursor = ''

  private readonly file: string

  constructor(ctx: Context, config: ClawBotConfig) {
    super(ctx, config, 'clawbot')
    this.internal = new ClawBotInternal(this)
    this.file = stateFile(ctx, config.selfId)
    const state = readState(this.file)
    this.cursor = state.cursor
    for (const [user, token] of Object.entries(state.contexts)) this.contexts.set(user, token)
    this.user = { id: config.selfId, name: 'ClawBot' }
    ctx.use(ClawBotPolling, this)
  }

  /** The poll loop starts the bot: only a successful `getupdates` proves the token works. */
  async initialize(callback: (bot: this) => Promise<void>): Promise<void> {
    await this.internal.notify('notifystart')
    await callback(this)
    this.logger.debug('listening updates %c', 'clawbot:' + this.selfId)
    this.online()
  }

  contextToken(userId: string): string | undefined {
    return this.contexts.get(userId)
  }

  async handleMessage(data: ClawBotMessage): Promise<void> {
    // ClawBot is direct-message only: a non-empty group id is not this bot's conversation. Direct messages may carry
    // `group_id: ""` and omit `message_type`, so only the bot's own echoes are dropped by kind.
    if (data.group_id) return
    if (data.message_type === MessageKind.Bot) return
    if (data.message_state === MessageState.Generating) return
    const userId = data.from_user_id
    if (userId === undefined || userId === '') return
    if (data.context_token !== undefined) {
      this.contexts.set(userId, data.context_token)
      this.saveState()
    }
    const message: Universal.Message = { id: '', content: '' }
    const session = this.session({
      type: 'message',
      timestamp: data.create_time_ms ?? Date.now(),
      channel: { id: userId, type: DIRECT },
      user: { id: userId },
      message
    })
    await decodeMessage(this, data, message)
    if (message.elements === undefined || message.elements.length === 0) return
    this.dispatch(session)
  }

  /** The cursor moves on every poll; only a real change is worth a write. */
  resume(cursor: string): void {
    if (cursor === this.cursor) return
    this.cursor = cursor
    this.saveState()
  }

  override async createDirectChannel(id: string) {
    return { id, type: DIRECT }
  }

  private saveState(): void {
    try {
      writeState(this.file, { cursor: this.cursor, contexts: Object.fromEntries(this.contexts) })
    } catch (error) {
      // Losing the cursor costs one poll round, not the session; say so instead of failing the loop.
      this.logger.warn('unable to save the iLink runtime state: %s', error instanceof Error ? error.message : error)
    }
  }
}

/** The encoder is typed against the base class, so it narrows the bot back before using the adapter. */
export function isClawBot(bot: Bot<Context>): bot is ClawBot {
  return bot.platform === 'clawbot' && typeof Reflect.get(bot, 'contextToken') === 'function'
}
