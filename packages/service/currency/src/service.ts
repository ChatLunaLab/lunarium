import { type Context, Service } from 'cordis'
import type { Session } from 'koishi'
import { loggerOf } from '@chatluna/utils'
import type { Config } from './config'
import { extendDatabase } from './database'
import { assertAccount, assertConcreteCurrency, assertPositiveInt, Ledger, uuidv7 } from './ledger'
import { Recovery } from './recovery'
import type {
  Balance,
  ChangeKind,
  Charge,
  ChargeDraft,
  EntriesFilter,
  EntriesPage,
  Entry,
  Leg,
  Target,
  WriteOptions
} from './types'

interface ActiveChargeState {
  id: string
  account: string
  amount: number
  closed: boolean
  detached: boolean
  charge: Charge
}

export class CurrencyService extends Service {
  readonly boot = uuidv7()
  readonly ledger: Ledger
  readonly recovery: Recovery
  private readonly activeCharges = new Map<string, ActiveChargeState>()

  constructor(
    ctx: Context,
    public readonly config: Config
  ) {
    super(ctx, 'chatluna:currency')
    this.ledger = new Ledger(ctx, config, this.boot)
    this.recovery = new Recovery(
      ctx,
      config,
      this.ledger,
      (kind, entries) => this.emitChange(kind, entries),
      (id) => {
        const state = this.activeCharges.get(id)
        if (state) {
          state.closed = true
          this.activeCharges.delete(id)
        }
      }
    )
  }

  async [Service.init](): Promise<void> {
    extendDatabase(this.ctx)
    await this.recovery.recoverStaleHolds()
    this.recovery.start()
  }

  private emitChange(kind: ChangeKind, entries: Entry[]): void {
    if (entries.length === 0) return
    try {
      this.ctx.emit('currency/change', { kind, entries })
    } catch (error) {
      loggerOf(this.ctx).warn('currency/change listener error: %o', error)
    }
  }

  displayName(currency?: string): string {
    const resolved = this.ledger.resolveCurrency(currency)
    return this.config.names[resolved] ?? resolved
  }

  resolveSessionScope(session?: Pick<Session, 'platform' | 'guildId' | 'isDirect'>): string {
    if (!session || session.isDirect || !session.guildId || !session.platform) return ''
    if (this.config.scope === 'guild') {
      return `guild:${session.platform}:${session.guildId}`
    }
    return ''
  }

  async balance(account: string, target?: Target): Promise<number> {
    return this.ledger.balance(account, target?.currency, target?.scope)
  }

  async balances(account: string, scope?: string): Promise<Balance[]> {
    return this.ledger.balances(account, scope)
  }

  async gain(account: string, amount: number, options: WriteOptions & { key?: string } = {}): Promise<boolean> {
    assertAccount(account)
    assertPositiveInt(amount, 'amount')
    const currency = this.ledger.resolveCurrency(options.currency)
    assertConcreteCurrency(currency)
    const scope = this.ledger.resolveScope(options.scope)
    const result = await this.ledger.commitLegs([{ account, currency, scope, delta: amount }], {
      source: options.source ?? 'gain',
      reason: options.reason,
      key: options.key,
      kind: 'gain'
    })
    if (result.applied) this.emitChange('gain', result.entries)
    return result.applied
  }

  async hold(
    account: string,
    amount: number,
    options: WriteOptions & { ttl?: number; session?: Session } = {}
  ): Promise<Charge | undefined> {
    assertAccount(account)
    assertPositiveInt(amount, 'amount')
    const currency = this.ledger.resolveCurrency(options.currency)
    const scope = this.ledger.resolveScope(options.scope)
    const source = options.source ?? 'hold'

    const draft: ChargeDraft = {
      account,
      scope,
      currency,
      amount,
      source,
      ...(options.session ? { session: options.session } : {})
    }
    const rejected = await this.ctx.serial('currency/before-charge', draft)
    if (rejected === true) return undefined

    if (!Number.isSafeInteger(draft.amount) || draft.amount < 0) {
      throw new RangeError(`currency/before-charge produced invalid amount: ${String(draft.amount)}`)
    }
    if (draft.amount === 0) {
      return {
        id: uuidv7(),
        account,
        amount: 0,
        closed: true,
        settle: async () => false,
        refund: async () => false,
        detach: () => {}
      }
    }

    const ttl = options.ttl ?? this.config.holdTimeout
    const entry = await this.ledger.createHold({
      account: draft.account,
      scope: draft.scope,
      currency: draft.currency,
      amount: draft.amount,
      source: draft.source,
      reason: options.reason,
      ttl
    })
    if (!entry) return undefined

    this.emitChange('hold', [entry])
    return this.createChargeHandle(entry)
  }

  private createChargeHandle(entry: Entry): Charge {
    const state: ActiveChargeState = {
      id: entry.id,
      account: entry.account,
      amount: Math.abs(entry.amount),
      closed: entry.status !== 'held',
      detached: entry.detached,
      charge: null as unknown as Charge
    }

    const charge: Charge = {
      get id() {
        return state.id
      },
      get account() {
        return state.account
      },
      get amount() {
        return state.amount
      },
      get closed() {
        return state.closed
      },
      settle: async (actual?: number): Promise<boolean> => {
        if (state.closed) return false
        const settled = await this.ledger.settleHold(state.id, actual)
        state.closed = true
        this.activeCharges.delete(state.id)
        if (!settled) return false
        this.emitChange('settle', [settled])
        return true
      },
      refund: async (reason?: string): Promise<boolean> => {
        if (state.closed) return false
        const refunded = await this.ledger.refundHold(state.id, reason)
        state.closed = true
        this.activeCharges.delete(state.id)
        if (!refunded) return false
        this.emitChange('refund', [refunded])
        return true
      },
      detach: (ttl?: number): void => {
        if (state.closed) return
        state.detached = true
        const expiresAt = new Date(Date.now() + (ttl ?? this.config.detachTtl))
        void this.ledger.markDetached(state.id, expiresAt).catch((err) => {
          loggerOf(this.ctx).warn('failed to mark hold %s detached: %o', state.id, err)
        })
      }
    }
    state.charge = charge
    if (!state.closed) {
      this.activeCharges.set(state.id, state)
    }
    return charge
  }

  isDetached(id: string): boolean {
    return this.activeCharges.get(id)?.detached ?? false
  }

  async charge(id: string): Promise<Charge | undefined> {
    const existing = this.activeCharges.get(id)
    if (existing && !existing.closed) return existing.charge
    const row = await this.ledger.entry({ id })
    if (!row || row.status !== 'held' || row.boot !== this.boot) return undefined
    return this.createChargeHandle(row)
  }

  async cost(account: string, amount: number, options: WriteOptions = {}): Promise<boolean> {
    const ch = await this.hold(account, amount, options)
    if (!ch) return false
    if (ch.closed) return true
    return ch.settle()
  }

  async transfer(
    from: string,
    to: string,
    amount: number,
    options: WriteOptions & { key?: string; tax?: number } = {}
  ): Promise<boolean> {
    assertAccount(from)
    assertAccount(to)
    assertPositiveInt(amount, 'amount')
    const currency = this.ledger.resolveCurrency(options.currency)
    assertConcreteCurrency(currency)
    const scope = this.ledger.resolveScope(options.scope)
    const taxRate = options.tax ?? 0
    if (typeof taxRate !== 'number' || Number.isNaN(taxRate) || taxRate < 0 || taxRate >= 1) {
      throw new RangeError(`tax must be in [0, 1), received ${String(taxRate)}`)
    }
    const taxAmount = Math.floor(amount * taxRate)
    const netAmount = amount - taxAmount
    const legs: Leg[] = [{ account: from, currency, scope, delta: -amount }]
    if (netAmount > 0) {
      legs.push({ account: to, currency, scope, delta: netAmount })
    }
    if (taxAmount > 0) {
      legs.push({ account: this.config.taxAccount, currency, scope, delta: taxAmount })
    }
    const result = await this.ledger.commitLegs(legs, {
      source: options.source ?? 'transfer',
      reason: options.reason,
      key: options.key,
      kind: 'transfer'
    })
    if (result.applied) this.emitChange('transfer', result.entries)
    return result.applied
  }

  async exchange(
    legs: readonly Leg[],
    options: { source?: string; reason?: string; key?: string } = {}
  ): Promise<boolean> {
    const result = await this.ledger.commitLegs(legs, {
      source: options.source ?? 'exchange',
      reason: options.reason,
      key: options.key,
      kind: 'exchange'
    })
    if (result.applied) this.emitChange('exchange', result.entries)
    return result.applied
  }

  async set(account: string, value: number, options: WriteOptions & { key?: string } = {}): Promise<void> {
    const currency = this.ledger.resolveCurrency(options.currency)
    const scope = this.ledger.resolveScope(options.scope)
    const result = await this.ledger.setBalance(account, value, {
      currency,
      scope,
      source: options.source ?? 'admin:set',
      reason: options.reason,
      key: options.key
    })
    if (result.applied && result.entries.length > 0) {
      this.emitChange('set', result.entries)
    }
  }

  async reverse(entryId: string, reason: string): Promise<boolean> {
    const target = await this.ledger.entry({ id: entryId })
    if (!target || target.status !== 'settled' || target.amount === 0) return false

    const already = await this.ctx.database.get('chatluna_currency_entry', {
      ref: target.id,
      source: 'reverse'
    })
    if (already.length > 0) return false

    const legs: Leg[] = [
      {
        account: target.account,
        currency: target.currency,
        scope: target.scope,
        delta: -target.amount
      }
    ]

    const result = await this.ledger.commitLegs(legs, {
      source: 'reverse',
      reason,
      ref: target.id,
      kind: 'reverse'
    })
    if (result.applied) this.emitChange('reverse', result.entries)
    return result.applied
  }

  async refund(entryId: string, reason?: string): Promise<boolean> {
    const refunded = await this.ledger.refundHold(entryId, reason)
    if (!refunded) return false
    const state = this.activeCharges.get(entryId)
    if (state) {
      state.closed = true
      this.activeCharges.delete(entryId)
    }
    this.emitChange('refund', [refunded])
    return true
  }

  async entry(query: { id: string } | { key: string }): Promise<Entry | undefined> {
    return this.ledger.entry(query)
  }

  async entries(filter?: EntriesFilter, page?: EntriesPage): Promise<{ rows: Entry[]; total: number }> {
    return this.ledger.entries(filter, page)
  }
}
