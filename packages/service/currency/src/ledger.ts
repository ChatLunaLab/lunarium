import { randomBytes } from 'node:crypto'
import type { Context } from 'cordis'
import { $, type Database } from '@cordisjs/plugin-database'
import type { Config } from './config'
import type { Balance, ChangeKind, EntriesFilter, EntriesPage, Entry, Leg } from './types'

export const ACCOUNT_RE = /^[a-z][a-z0-9_-]*:\S+$/

export class InsufficientBalanceError extends Error {
  constructor() {
    super('insufficient balance')
    this.name = 'InsufficientBalanceError'
  }
}

export class DuplicateKeyError extends Error {
  constructor(key: string) {
    super(`duplicate idempotency key: ${key}`)
    this.name = 'DuplicateKeyError'
  }
}

export function uuidv7(): string {
  const bytes = randomBytes(16)
  const now = BigInt(Date.now())
  bytes[0] = Number((now >> 40n) & 0xffn)
  bytes[1] = Number((now >> 32n) & 0xffn)
  bytes[2] = Number((now >> 24n) & 0xffn)
  bytes[3] = Number((now >> 16n) & 0xffn)
  bytes[4] = Number((now >> 8n) & 0xffn)
  bytes[5] = Number(now & 0xffn)
  bytes[6] = (bytes[6]! & 0x0f) | 0x70
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function assertAccount(account: string): void {
  if (typeof account !== 'string' || !ACCOUNT_RE.test(account)) {
    throw new TypeError(`Invalid account identifier: ${String(account)}`)
  }
}

export function assertPositiveInt(value: number, label = 'amount'): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive safe integer, received ${String(value)}`)
  }
}

export function assertNonNegativeInt(value: number, label = 'value'): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer, received ${String(value)}`)
  }
}

export function assertConcreteCurrency(currency: string): void {
  if (typeof currency !== 'string' || currency.trim() === '') {
    throw new TypeError('currency must be a non-empty string')
  }
}

function writeAffected(result: unknown): number {
  if (result !== null && typeof result === 'object') {
    const r = result as { matched?: number; modified?: number }
    if (typeof r.matched === 'number') return r.matched
    if (typeof r.modified === 'number') return r.modified
  }
  return 1
}

async function debitConcrete(
  tx: Database,
  account: string,
  scope: string,
  currency: string,
  amount: number,
  now: Date
): Promise<void> {
  const res = await tx.set(
    'chatluna_currency_balance',
    { account, scope, currency, value: { $gte: amount } },
    (row) => ({ value: $.sub(row.value, amount), updatedAt: now })
  )
  if (writeAffected(res) === 0) throw new InsufficientBalanceError()
}

async function creditConcrete(
  tx: Database,
  account: string,
  scope: string,
  currency: string,
  amount: number,
  now: Date
): Promise<void> {
  const existing = await tx.get('chatluna_currency_balance', { account, scope, currency })
  if (existing.length > 0) {
    await tx.set(
      'chatluna_currency_balance',
      { account, scope, currency },
      (row) => ({ value: $.add(row.value, amount), updatedAt: now })
    )
  } else {
    await tx.create('chatluna_currency_balance', {
      account,
      scope,
      currency,
      value: amount,
      updatedAt: now
    })
  }
}

export class Ledger {
  private writeTail: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly ctx: Context,
    private readonly config: Config,
    readonly boot: string
  ) {}

  private transact<T>(fn: (tx: Database) => Promise<T>): Promise<T> {
    const run = this.writeTail.then(() => this.ctx.database.transact(fn))
    this.writeTail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  resolveCurrency(currency?: string): string {
    return currency && currency.trim() !== '' ? currency : this.config.defaultCurrency
  }

  resolveScope(scope?: string): string {
    return scope ?? ''
  }

  async balance(account: string, currency?: string, scope?: string): Promise<number> {
    assertAccount(account)
    const cur = this.resolveCurrency(currency)
    const sc = this.resolveScope(scope)
    const rows = await this.ctx.database.get('chatluna_currency_balance', {
      account,
      scope: sc,
      currency: cur
    })
    return rows[0]?.value ?? 0
  }

  async balances(account: string, scope?: string): Promise<Balance[]> {
    assertAccount(account)
    const query: Record<string, unknown> = { account }
    if (scope !== undefined) query['scope'] = scope
    return this.ctx.database.get('chatluna_currency_balance', query)
  }

  async createHold(input: {
    account: string
    scope: string
    currency: string
    amount: number
    source: string
    reason?: string
    ttl: number
  }): Promise<Entry | undefined> {
    try {
      return await this.transact(async (tx) => {
        const now = new Date()
        await debitConcrete(tx, input.account, input.scope, input.currency, input.amount, now)
        const row: Entry = {
          id: uuidv7(),
          account: input.account,
          scope: input.scope,
          currency: input.currency,
          amount: -input.amount,
          status: 'held',
          source: input.source,
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
          boot: this.boot,
          detached: false,
          expiresAt: new Date(now.getTime() + input.ttl),
          createdAt: now
        }
        await tx.create('chatluna_currency_entry', row)
        return row
      })
    } catch (error) {
      if (error instanceof InsufficientBalanceError) return undefined
      throw error
    }
  }

  async settleHold(id: string, actual?: number): Promise<Entry | undefined> {
    return this.transact(async (tx) => {
      const [existing] = await tx.get('chatluna_currency_entry', { id })
      if (!existing || existing.status !== 'held') return undefined

      const held = Math.abs(existing.amount)
      const finalAmount = actual ?? held
      if (!Number.isSafeInteger(finalAmount) || finalAmount < 0 || finalAmount > held) {
        throw new RangeError(`settle actual (${String(finalAmount)}) must be an integer in [0, ${held}]`)
      }

      const now = new Date()
      const diff = held - finalAmount
      if (diff > 0) {
        await creditConcrete(tx, existing.account, existing.scope, existing.currency, diff, now)
      }

      const update: Partial<Entry> = {
        status: 'settled',
        amount: -finalAmount,
        closedAt: now
      }
      const res = await tx.set('chatluna_currency_entry', { id, status: 'held' }, update)
      if (writeAffected(res) === 0) return undefined

      return { ...existing, ...update }
    })
  }

  async refundHold(id: string, reason?: string): Promise<Entry | undefined> {
    return this.transact(async (tx) => {
      const [existing] = await tx.get('chatluna_currency_entry', { id })
      if (!existing || existing.status !== 'held') return undefined

      const now = new Date()
      const update: Partial<Entry> = {
        status: 'refunded',
        closedAt: now,
        ...(reason !== undefined ? { reason } : {})
      }
      const res = await tx.set('chatluna_currency_entry', { id, status: 'held' }, update)
      if (writeAffected(res) === 0) return undefined

      const held = Math.abs(existing.amount)
      if (held > 0) {
        await creditConcrete(tx, existing.account, existing.scope, existing.currency, held, now)
      }

      return { ...existing, ...update }
    })
  }

  async markDetached(id: string, expiresAt: Date): Promise<void> {
    await this.ctx.database.set(
      'chatluna_currency_entry',
      { id, status: 'held' },
      { detached: true, expiresAt }
    )
  }

  async commitLegs(
    legs: readonly Leg[],
    options: {
      source: string
      reason?: string
      key?: string
      ref?: string
      kind: ChangeKind
    }
  ): Promise<{ applied: boolean; entries: Entry[] }> {
    if (legs.length === 0) return { applied: true, entries: [] }
    for (const leg of legs) {
      assertAccount(leg.account)
      assertConcreteCurrency(leg.currency)
      if (!Number.isSafeInteger(leg.delta) || leg.delta === 0) {
        throw new RangeError(`Leg delta must be a non-zero safe integer, received ${String(leg.delta)}`)
      }
    }

    try {
      const entries = await this.transact(async (tx) => {
        if (options.key !== undefined) {
          const dup = await tx.get('chatluna_currency_entry', { key: options.key })
          if (dup.length > 0) throw new DuplicateKeyError(options.key)
        }

        const now = new Date()
        const sharedRef = options.ref ?? (legs.length > 1 ? uuidv7() : undefined)

        for (const leg of legs) {
          if (leg.delta < 0) {
            await debitConcrete(tx, leg.account, this.resolveScope(leg.scope), leg.currency, -leg.delta, now)
          }
        }
        for (const leg of legs) {
          if (leg.delta > 0) {
            await creditConcrete(tx, leg.account, this.resolveScope(leg.scope), leg.currency, leg.delta, now)
          }
        }

        const created: Entry[] = []
        for (let i = 0; i < legs.length; i++) {
          const leg = legs[i]!
          const row: Entry = {
            id: uuidv7(),
            ...(i === 0 && options.key !== undefined ? { key: options.key } : {}),
            ...(sharedRef !== undefined ? { ref: sharedRef } : {}),
            account: leg.account,
            scope: this.resolveScope(leg.scope),
            currency: leg.currency,
            amount: leg.delta,
            status: 'settled',
            source: options.source,
            ...(options.reason !== undefined ? { reason: options.reason } : {}),
            boot: this.boot,
            detached: false,
            createdAt: now,
            closedAt: now
          }
          await tx.create('chatluna_currency_entry', row)
          created.push(row)
        }
        return created
      })
      return { applied: true, entries }
    } catch (error) {
      if (error instanceof InsufficientBalanceError || error instanceof DuplicateKeyError) {
        return { applied: false, entries: [] }
      }
      throw error
    }
  }

  async setBalance(
    account: string,
    value: number,
    options: { currency: string; scope: string; source: string; reason?: string; key?: string }
  ): Promise<{ applied: boolean; entries: Entry[] }> {
    assertAccount(account)
    assertNonNegativeInt(value, 'value')
    assertConcreteCurrency(options.currency)

    try {
      const entries = await this.transact(async (tx) => {
        if (options.key !== undefined) {
          const dup = await tx.get('chatluna_currency_entry', { key: options.key })
          if (dup.length > 0) throw new DuplicateKeyError(options.key)
        }
        const now = new Date()
        const existing = await tx.get('chatluna_currency_balance', {
          account,
          scope: options.scope,
          currency: options.currency
        })
        const current = existing[0]?.value ?? 0
        const delta = value - current

        if (existing.length > 0) {
          await tx.set(
            'chatluna_currency_balance',
            { account, scope: options.scope, currency: options.currency },
            { value, updatedAt: now }
          )
        } else {
          await tx.create('chatluna_currency_balance', {
            account,
            scope: options.scope,
            currency: options.currency,
            value,
            updatedAt: now
          })
        }

        if (delta === 0) return []
        const row: Entry = {
          id: uuidv7(),
          ...(options.key !== undefined ? { key: options.key } : {}),
          account,
          scope: options.scope,
          currency: options.currency,
          amount: delta,
          status: 'settled',
          source: options.source,
          ...(options.reason !== undefined ? { reason: options.reason } : {}),
          boot: this.boot,
          detached: false,
          createdAt: now,
          closedAt: now
        }
        await tx.create('chatluna_currency_entry', row)
        return [row]
      })
      return { applied: true, entries }
    } catch (error) {
      if (error instanceof DuplicateKeyError) return { applied: false, entries: [] }
      throw error
    }
  }

  async entry(query: { id: string } | { key: string }): Promise<Entry | undefined> {
    const rows = await this.ctx.database.get('chatluna_currency_entry', query)
    return rows[0]
  }

  async entries(filter: EntriesFilter = {}, page: EntriesPage = {}): Promise<{ rows: Entry[]; total: number }> {
    const query: Record<string, unknown> = {}
    if (filter.account !== undefined) query['account'] = filter.account
    if (filter.scope !== undefined) query['scope'] = filter.scope
    if (filter.currency !== undefined) query['currency'] = filter.currency
    if (filter.status !== undefined) query['status'] = filter.status
    if (filter.source !== undefined) query['source'] = filter.source
    if (filter.ref !== undefined) query['ref'] = filter.ref
    if (filter.since !== undefined || filter.until !== undefined) {
      const range: Record<string, Date> = {}
      if (filter.since !== undefined) range['$gte'] = filter.since
      if (filter.until !== undefined) range['$lte'] = filter.until
      query['createdAt'] = range
    }

    const limit = Math.min(Math.max(page.limit ?? 50, 1), 500)
    const offset = Math.max(page.offset ?? 0, 0)

    const [rows, total] = await Promise.all([
      this.ctx.database
        .select('chatluna_currency_entry', query)
        .orderBy('createdAt', 'desc')
        .offset(offset)
        .limit(limit)
        .execute(),
      this.ctx.database.eval('chatluna_currency_entry', (row) => $.count(row.id), query)
    ])

    return { rows, total: Number(total) || 0 }
  }
}
