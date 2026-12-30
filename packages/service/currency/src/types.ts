import type { Awaitable } from 'cosmokit'
import type { Argv, Computed, Session } from 'koishi'
import type { CurrencyService } from './service'

export type EntryStatus = 'held' | 'settled' | 'refunded'

export type ChangeKind =
  | 'gain'
  | 'hold'
  | 'settle'
  | 'refund'
  | 'expire'
  | 'recover'
  | 'transfer'
  | 'exchange'
  | 'set'
  | 'reverse'

export interface Balance {
  account: string
  scope: string
  currency: string
  value: number
  updatedAt: Date
}

export interface Entry {
  id: string
  key?: string
  ref?: string
  account: string
  scope: string
  currency: string
  amount: number
  status: EntryStatus
  source: string
  reason?: string
  boot: string
  detached: boolean
  expiresAt?: Date
  createdAt: Date
  closedAt?: Date
}

export interface Target {
  currency?: string
  scope?: string
}

export interface WriteOptions extends Target {
  source?: string
  reason?: string
}

export interface Leg {
  account: string
  currency: string
  scope?: string
  delta: number
}

export interface Charge {
  readonly id: string
  readonly account: string
  readonly amount: number
  readonly closed: boolean
  settle(actual?: number): Promise<boolean>
  refund(reason?: string): Promise<boolean>
  detach(ttl?: number): void
}

export interface ChargeDraft {
  account: string
  scope: string
  currency: string
  amount: number
  source: string
  session?: Session
}

export interface CurrencyChangeEvent {
  kind: ChangeKind
  entries: Entry[]
}

export interface Price {
  amount: Computed<number>
  currency?: string
}

export interface StaticPrice {
  amount: number
  currency?: string
}

export interface EntriesFilter {
  account?: string
  scope?: string
  currency?: string
  status?: EntryStatus
  source?: string
  ref?: string
  since?: Date
  until?: Date
}

export interface EntriesPage {
  limit?: number
  offset?: number
}

export type {} from 'chatluna/namespace'

declare module 'cordis' {
  interface Context {
    'chatluna:currency': CurrencyService
  }

  interface Events {
    'command/after-execute'(argv: Argv, outcome: 'ok' | 'aborted' | 'error'): Awaitable<void>
    'currency/before-charge'(draft: ChargeDraft): Awaitable<void | boolean>
    'currency/change'(change: CurrencyChangeEvent): void
  }
}

declare module '@cordisjs/database' {
  interface Tables {
    chatluna_currency_balance: Balance
    chatluna_currency_entry: Entry
  }
}

declare module 'koishi' {
  namespace Command {
    interface Config {
      price?: Price
    }
  }

  interface Argv {
    charge?: Charge
  }

  namespace Argv {
    interface OptionConfig {
      free?: boolean
    }
  }
}
