import { Adapter, type Context } from '@satorijs/core'
import type { ClawBot } from './bot'
import { ClawBotSessionExpired } from './internal'

/** `Universal.Status.RECONNECT`; the enum is declared const, which this build cannot reference. */
const RECONNECT = 4

/** The channel answers long polls with its own wait, and with 5xx or a dropped socket in between. */
export class ClawBotPolling extends Adapter<Context, ClawBot> {
  static reusable = true

  private controller: AbortController | undefined

  /** The bot arrives as the mounting config, which is also what the framework forks this adapter with. */
  constructor(
    ctx: Context,
    private readonly bot: ClawBot
  ) {
    super(ctx)
  }

  override async connect(): Promise<void> {
    const controller = new AbortController()
    this.controller = controller
    // The loop runs detached from `connect` so the bot can come online; it reports its own failures.
    await this.bot.initialize(() => {
      this.poll(controller.signal)
      return Promise.resolve()
    })
  }

  override async disconnect(): Promise<void> {
    this.controller?.abort()
    this.controller = undefined
    // Best-effort notice: nothing waits for it, and the bot is on its way out anyway.
    this.bot.internal.notify('notifystop')
  }

  private async poll(signal: AbortSignal): Promise<void> {
    const bot = this.bot
    while (!signal.aborted) {
      try {
        const updates = await bot.internal.getUpdates(bot.cursor, signal)
        // A long poll can outlive its fiber; drop whatever it returned then.
        if (signal.aborted) return
        bot.resume(updates.cursor)
        for (const message of updates.messages) await bot.handleMessage(message)
      } catch (error) {
        if (signal.aborted) return
        // A bot that is offline is either stopping or already gone; there is nothing left to report to.
        if (!bot.isActive) return
        // The token is dead and retrying cannot help: go offline with the reason the card acts on.
        if (error instanceof ClawBotSessionExpired) {
          bot.logger.warn('iLink session expired: %s', message(error))
          return bot.offline(error)
        }
        bot.logger.warn('failed to get updates: %s', message(error))
        bot.status = RECONNECT
        await waitRetry(bot.config.retryInterval * 1000, signal)
      }
    }
  }
}

function waitRetry(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
