# Agent Note: Currency top-up service

Status: implemented

## Problem

Operators want users to buy currency with real money through external payment providers, and other plugins (VIP,
achievements, promotions) want to react when someone tops up. A payment notification can be delivered more than once,
can arrive after the process restarted, and can name an order or a user the bot no longer recognises. None of these
may credit twice, and none may silently drop money that was paid. Providers differ only in how they sign and shape
their notifications, so the order logic must be shared rather than written once per provider. See
[currency system](./2026-12-14-currency-system.en.md).

## Proposal

### Package

`packages/service/currency-topup` → `chatluna-plugin-currency-topup`, plugin `chatluna-currency-topup`, service
`chatluna_currency_topup`. `inject: ['chatluna_currency', 'model', 'database', 'server']`; the user command mounts
with `ctx.inject(['koishi'], …)`. Provider packages register into it; it ships no provider itself.

### Products

```ts
interface Product {
  title: string
  fiat: string // ISO 4217, e.g. 'CNY'
  price: number // minor units (fen, cents)
  grant: { currency: string; amount: number; scope?: string } // concrete currency
}
// Config.products: Dict<Product>, keyed by sku
```

A receipt is matched to a product by sku, or by a pending order that names one. A provider may carry an explicit
grant instead (see the webhook note), but only when its own config trusts it. Core never converts fiat amounts with a
rate.

### Orders

```ts
// chatluna_currency_topup_order, primary id, unique [provider, externalId]; never deleted by ledger retention
interface Order {
  id: string // UUIDv7, also the out-trade-no shown to the provider
  provider: string
  externalId?: string // provider transaction id, set once paid
  account?: string
  sku?: string
  fiat: string
  price?: number // expected, for pending orders
  paid?: number // reported by the provider, minor units
  grantCurrency?: string
  grantScope: string
  grantAmount?: number // final amount, after currency/before-topup
  status: 'pending' | 'paid' | 'credited' | 'expired' | 'rejected'
  entry?: string // ledger entry id
  note?: string // rejection reason or admin note
  payload?: string // verified raw notification, for audit
  createdAt: Date
  paidAt?: Date
  creditedAt?: Date
}
```

### Flow

1. **Optional checkout.** `chatluna.currency.topup [sku]` (no sku: list products) calls `create(account, sku, provider)`,
   which writes a `pending` order and returns `provider.checkout(order)` (a URL and/or text) to the user. Pending
   orders expire after `orderTtl`. A payment that arrives for an expired order is still credited.
2. **Receive.** `POST {path}/:provider` reads the raw body (limit 64 KiB) and calls `provider.receive(request)`. That
   call verifies the signature and returns a `Receipt`, or throws `TopupError(status)`. The route is public and does
   not pass WebUI auth.
3. **Deduplicate.** An order with the same `(provider, externalId)` that is already `paid`, `credited` or `rejected`
   is acknowledged as a duplicate and nothing else happens.
4. **Resolve.** The receipt's `order` id selects the pending order (account, fiat and `paid ≥ price` must match).
   Without an order id, its `account` plus `sku` (or trusted `grant`) are used. If anything is unresolvable (unknown
   account, sku or order, or a mismatch), the order is stored as `rejected` with a `note` and the payload, the event
   `currency/topup-rejected` fires, and the provider still gets a success acknowledgement. The money was paid, so an
   admin resolves the order in the WebUI rather than the provider retrying forever.
5. **Hook.** The serial `currency/before-topup(draft)` may change `draft.grant.amount`, for example for a first-time
   bonus. It cannot deny: the money is already paid.
6. **Commit.** The order is written as `paid`, with `externalId` and the final grant. Then
   `chatluna_currency.gain(account, amount, { currency, scope, source: 'topup:<provider>', key: 'topup:<order id>' })`
   runs, the order becomes `credited` with its `entry`, and `currency/topup(order, entry)` fires.
7. **Recovery.** On start, and on a timer, every `paid` order runs step 6 again. The ledger key makes `gain` a no-op
   when it already happened; the order is then linked to `entry({ key })` and marked `credited` without a second
   event.

### API

```ts
provider(provider: TopupProvider): () => void // bound to the caller's ctx
create(account, sku, provider): Promise<{ order: Order; checkout?: Checkout }>
orders(filter, page): Promise<{ rows: Order[]; total: number }>
resolve(orderId, patch: { account?: string; sku?: string; grantAmount?: number; note?: string }): Promise<Order> // admin: rejected → credited
retry(orderId): Promise<Order> // admin: re-run step 6 for a paid order

interface TopupProvider {
  name: string // route segment and order.provider
  receive(request: TopupRequest): Promise<Receipt>
  checkout?(order: Order): Promise<Checkout>
  acknowledge?(result: 'credited' | 'duplicate' | 'rejected'): { status: number; body: string | object } // provider-specific ack, default 200 { ok: true }
}
interface TopupRequest { headers: Dict<string>; query: Dict<string>; body: Buffer }
interface Receipt {
  externalId: string
  order?: string
  account?: string
  sku?: string
  grant?: { currency: string; amount: number; scope?: string }
  fiat: string
  paid: number
  payload: unknown
}
interface Checkout { url?: string; text?: string }
```

### Events

```ts
'currency/before-topup'(draft: { order: Order; receipt: Receipt; grant: { currency: string; scope: string; amount: number } }): Awaitable<void>
'currency/topup'(order: Order, entry: Entry): void
'currency/topup-rejected'(order: Order): void
```

All three are in-process, emitted after commit. The order table, not the events, is the record of what was paid.

### Config

```ts
interface Config {
  path: string // '/currency/topup'
  provider: string // default provider for chatluna.currency.topup
  products: Dict<Product>
  orderTtl: number // Time.hour * 2
  reconcileInterval: number // Time.minute * 5
}
```

## Alternatives considered

- **Each provider writes its own orders and credits.** Rejected: every provider would reimplement deduplication and
  recovery.
- **Rely on the ledger key alone.** Rejected: ledger retention deletes old keys, and a late provider retry after 90
  days would credit again. The permanent `(provider, externalId)` constraint catches it.
- **Answer unresolvable receipts with an error so the provider retries.** Rejected: the order never resolves without
  an admin, and the paid money stays invisible in the meantime.
- **Let `before-topup` deny a payment.** Rejected: denial after payment strands money; use `rejected` plus a manual
  refund outside the bot.
- **Fiat-to-credit rates.** Rejected for v1: products give exact integer grants and avoid rounding.

## Acceptance criteria

- The same notification delivered twice, or concurrently, credits once and acknowledges both.
- Killing the process between `paid` and `credited` leads to exactly one credit after restart and no second
  `currency/topup` event.
- A receipt for an unknown account, sku or order is stored as `rejected`, acknowledged, and creditable from
  `resolve()`.
- A payment for an expired pending order is credited.
- `currency/before-topup` can raise the grant; the stored order shows the final amount.
- Orders survive ledger retention.
- A provider registered from a plugin is removed when that plugin is disposed; its route then answers 404.

## Risks

- **Compliance.** Selling virtual currency for real money is regulated in many regions; the README states that
  operators are responsible.
- **Refunds and chargebacks** are not handled in v1. A provider-side refund needs a manual `reverse` in the WebUI.
- **Public route.** It must be reachable from the provider (reverse proxy, HTTPS); a misconfigured proxy that strips
  headers breaks signatures.
- **Raw body.** `@cordisjs/plugin-server` must expose the unparsed body for signature checks; if it does not, the
  route registers its own raw parser.
