# Agent Note: Generic signed top-up webhook

Status: implemented

## Problem

The first top-up provider should not tie the system to one payment company. Many operators already sell through an
existing shop, card-key site or self-hosted checkout that can call a URL once a payment succeeds. They need one
documented, signed callback that any such system can implement in a few lines. It is also the reference
implementation of `TopupProvider`. See [currency top-up service](./2026-12-14-currency-topup-service.en.md).

## Proposal

### Package

`packages/plugin/currency-topup-webhook` → `chatluna-plugin-currency-topup-webhook`, plugin
`chatluna-currency-topup-webhook`, `inject: ['chatluna_currency_topup']`. `apply` registers one provider and holds no
state.

### Config

```ts
interface Config {
  name: string // provider name and route segment, default 'webhook'; several instances need distinct names
  secret: string // Schema.string().role('secret').required()
  tolerance: number // allowed clock skew, Time.minute * 5
  trustGrant: boolean // accept body.grant instead of a sku, default false
  checkoutUrl?: string // template for chatluna.currency.topup, e.g. 'https://shop.example/pay?order={order}&sku={sku}'
}
```

### Protocol

`POST {path}/{name}` with `Content-Type: application/json` and:

- `X-ChatLuna-Timestamp`: Unix seconds.
- `X-ChatLuna-Signature`: `sha256=` + hex HMAC-SHA256 of `` `${timestamp}.${rawBody}` `` keyed with `secret`.

```json
{
  "id": "shop-txn-8812",
  "order": "0193b2c4-…",
  "account": "user:42",
  "sku": "pack-600",
  "grant": { "currency": "paid", "amount": 600 },
  "fiat": "CNY",
  "paid": 600
}
```

`id`, `fiat` and `paid` (minor units) are required. Either `order` (from a checkout) or `account` is required. Either
`sku` or, with `trustGrant`, `grant` is required. A body with `order` that has neither `sku` nor `grant` uses the
order's sku.

`receive` checks, in order:
1. The timestamp is within `tolerance`.
2. The signature matches, compared with `crypto.timingSafeEqual`.
3. The JSON shape is valid per a Schema.

Then it maps the body to a `Receipt` (`externalId = id`). Failures throw `TopupError` 401 (time or signature) or 400
(shape).

Responses:
- `200 {"ok":true,"order":"…","status":"credited"|"duplicate"|"rejected"}` for every verified notification, so the
  sender can stop retrying.
- `401` / `400` otherwise.

The sender should retry on network errors and 5xx.

`checkout(order)` fills `checkoutUrl` with `{order}`, `{sku}`, `{account}`, `{price}` and `{fiat}`. Without
`checkoutUrl` the provider only accepts direct notifications.

The README includes a curl example and a ten-line Node sender.

## Alternatives considered

- **Afdian / EPay / Stripe first.** Deferred. Each has its own signature scheme and order API; they follow as
  separate `currency-topup-<provider>` packages on the same interface.
- **Shared secret in a header or query, without HMAC.** Rejected: it leaks through logs and proxies, and it cannot
  bind the body.
- **Signature without a timestamp.** Rejected: a captured request could be replayed indefinitely. The
  `(provider, externalId)` constraint already stops double credits, but it would not stop replays with fresh ids.
- **Trusting `grant` by default.** Rejected: a leaked secret would then mint arbitrary amounts instead of only buying
  configured products.

## Acceptance criteria

- A correctly signed request credits; a body changed after signing, a wrong secret or a stale timestamp gives 401 and
  writes nothing.
- A replay with the same `id` answers `duplicate` and does not credit.
- With `trustGrant` off, a body carrying only `grant` is rejected as 400.
- Two instances with different `name`s and secrets work side by side.
- The README's sample sender passes against a local instance.

## Risks

- **Secret handling.** The secret is in the ChatLuna config; operators must keep the config and backups private.
- **Clock skew** on the sender's machine beyond `tolerance` causes 401s; the error body says which check failed.
