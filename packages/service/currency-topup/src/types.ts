import type { Awaitable, Dict } from 'cosmokit'
import type { Entry } from 'chatluna-plugin-currency'
import type { CurrencyTopupService } from './service'

export type OrderStatus = 'pending' | 'paid' | 'credited' | 'expired' | 'rejected'

export interface ProductGrant {
  currency: string
  amount: number
  scope?: string
}

export interface Product {
  title: string
  fiat: string
  price: number
  grant: ProductGrant
}

export interface Order {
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
  createdAt: Date
  paidAt?: Date
  creditedAt?: Date
}

export interface TopupRequest {
  headers: Dict<string>
  query: Dict<string>
  body: Buffer
}

export interface Receipt {
  externalId: string
  order?: string
  account?: string
  sku?: string
  grant?: ProductGrant
  fiat: string
  paid: number
  payload: unknown
}

export interface Checkout {
  url?: string
  text?: string
}

export interface TopupProvider {
  name: string
  receive(request: TopupRequest): Promise<Receipt>
  checkout?(order: Order): Promise<Checkout>
  acknowledge?(
    result: 'credited' | 'duplicate' | 'rejected',
    order?: Order
  ): {
    status: number
    body: string | object
  }
}

export class TopupError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message)
    this.name = 'TopupError'
  }
}

export interface TopupOrderFilter {
  provider?: string
  status?: OrderStatus
  account?: string
  sku?: string
  since?: Date
  until?: Date
}

export interface TopupOrdersPage {
  limit?: number
  offset?: number
}

export interface TopupBeforeDraft {
  order: Order
  receipt: Receipt
  grant: {
    currency: string
    scope: string
    amount: number
  }
}

export interface ResolveOrderPatch {
  account?: string
  sku?: string
  grantAmount?: number
  grantCurrency?: string
  grantScope?: string
  note?: string
}

export type {} from 'chatluna/namespace'

declare module 'cordis' {
  interface Context {
    'chatluna:currency_topup': CurrencyTopupService
  }

  interface Events {
    'currency/before-topup'(draft: TopupBeforeDraft): Awaitable<void>
    'currency/topup'(order: Order, entry: Entry): void
    'currency/topup-rejected'(order: Order): void
  }
}

declare module '@cordisjs/database' {
  interface Tables {
    chatluna_currency_topup_order: Order
  }
}
