import type { Dict } from 'cosmokit'
import type { EntryStatus, ScopeMode, TransferConfig } from 'chatluna-plugin-currency'
import type { OrderStatus, Product } from 'chatluna-plugin-currency-topup'

export interface CurrencyMetaView {
  defaultCurrency: string
  names: Dict<string>
  scope: ScopeMode
  transfer: TransferConfig
  topupEnabled: boolean
  canView: boolean
  canManage: boolean
  providers: string[]
  products: Dict<Product>
}

export interface CirculationRow {
  scope: string
  currency: string
  total: number
  accounts: number
}

export interface SourceFlowRow {
  source: string
  inflow: number
  outflow: number
  net: number
}

export interface FlowWindowView {
  days: number
  rows: SourceFlowRow[]
}

export interface CurrencyOverviewView {
  circulation: CirculationRow[]
  openHolds: {
    count: number
    total: number
  }
  flows: FlowWindowView[]
}

export interface CurrencyBalanceView {
  scope: string
  currency: string
  value: number
  updatedAt: number
}

export interface CurrencyAccountView {
  account: string
  label?: string
  balances: CurrencyBalanceView[]
}

export interface CurrencyAccountsSnapshot {
  accounts: CurrencyAccountView[]
}

export interface CurrencyEntryView {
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
  detached: boolean
  expiresAt?: number
  createdAt: number
  closedAt?: number
}

export interface CurrencyEntriesSnapshot {
  rows: CurrencyEntryView[]
  total: number
}

export interface CurrencyTopupOrderView {
  id: string
  provider: string
  externalId?: string
  account?: string
  sku?: string
  fiat: string
  price?: number
  paid?: number
  grantCurrency?: string
  grantScope: string
  grantAmount?: number
  status: OrderStatus
  entry?: string
  note?: string
  payload?: string
  createdAt: number
  paidAt?: number
  creditedAt?: number
}

export interface CurrencyTopupOrdersSnapshot {
  rows: CurrencyTopupOrderView[]
  total: number
}

declare module '@chatluna/ui-client/client' {
  interface States {
    'currency.meta': CurrencyMetaView
    'currency.overview': CurrencyOverviewView
    'currency.accounts': CurrencyAccountsSnapshot
    'currency.entries': CurrencyEntriesSnapshot
    'currency.topup.orders': CurrencyTopupOrdersSnapshot
  }

  interface Actions {
    'currency.grant'(input: {
      account: string
      amount: number
      currency?: string
      scope?: string
      reason: string
    }): { ok: true }
    'currency.deduct'(input: {
      account: string
      amount: number
      currency?: string
      scope?: string
      reason: string
    }): { ok: boolean }
    'currency.set'(input: {
      account: string
      value: number
      currency?: string
      scope?: string
      reason: string
    }): { ok: true }
    'currency.settings.save'(input: {
      defaultCurrency: string
      names: Dict<string>
      scope: ScopeMode
      transfer: TransferConfig
    }): { ok: true }
    'currency.refund'(input: { entryId: string; reason?: string }): { ok: boolean }
    'currency.reverse'(input: { entryId: string; reason: string }): { ok: boolean }
    'currency.topup.resolve'(input: {
      orderId: string
      account?: string
      sku?: string
      grantAmount?: number
      grantCurrency?: string
      grantScope?: string
      note?: string
    }): { order: CurrencyTopupOrderView }
    'currency.topup.retry'(input: { orderId: string }): { order: CurrencyTopupOrderView }
    'currency.topup.products.save'(input: { products: Dict<Product> }): { ok: true }
  }
}
