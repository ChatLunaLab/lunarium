import type { Context } from 'cordis'
import type {} from '@cordisjs/timer'
import { loggerOf } from '@chatluna/utils'
import type { Config } from './config'
import type { Ledger } from './ledger'
import type { ChangeKind, Entry } from './types'

const DAY = 24 * 60 * 60_000

export class Recovery {
  constructor(
    private readonly ctx: Context,
    private readonly config: Config,
    private readonly ledger: Ledger,
    private readonly emitChange: (kind: ChangeKind, entries: Entry[]) => void,
    private readonly onClosed: (id: string) => void
  ) {}

  async recoverStaleHolds(): Promise<number> {
    const stale = await this.ctx.database.get('chatluna_currency_entry', {
      status: 'held',
      boot: { $ne: this.ledger.boot }
    })
    let count = 0
    for (const row of stale) {
      const refunded = await this.ledger.refundHold(row.id, 'recovered on startup')
      if (refunded) {
        count += 1
        this.onClosed(refunded.id)
        this.emitChange('recover', [refunded])
      }
    }
    if (count > 0) {
      loggerOf(this.ctx).info('recovered %d stale currency holds from previous boot', count)
    }
    return count
  }

  async sweepExpiredHolds(): Promise<number> {
    const now = new Date()
    const expired = await this.ctx.database.get('chatluna_currency_entry', {
      status: 'held',
      expiresAt: { $lte: now }
    })
    let count = 0
    for (const row of expired) {
      const refunded = await this.ledger.refundHold(row.id, 'hold expired')
      if (refunded) {
        count += 1
        this.onClosed(refunded.id)
        this.emitChange('expire', [refunded])
      }
    }
    return count
  }

  async pruneOldEntries(): Promise<void> {
    if (this.config.retention <= 0) return
    const cutoff = new Date(Date.now() - this.config.retention)
    await this.ctx.database.remove('chatluna_currency_entry', {
      status: { $ne: 'held' },
      closedAt: { $lte: cutoff }
    })
  }

  start(): void {
    if (this.config.sweepInterval > 0) {
      this.ctx.std.timer.interval(() => {
        void this.sweepExpiredHolds().catch((err) => {
          loggerOf(this.ctx).warn('currency hold sweep failed: %o', err)
        })
      }, this.config.sweepInterval)
    }

    if (this.config.retention > 0) {
      this.ctx.std.timer.interval(() => {
        void this.pruneOldEntries().catch((err) => {
          loggerOf(this.ctx).warn('currency retention cleanup failed: %o', err)
        })
      }, DAY)
    }
  }
}
