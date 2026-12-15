# Agent Note: Currency WebUI

Status: implemented

## Problem

Admins price commands, inspect balances, fix mistakes and watch top-ups. Doing this through chat commands and config
files does not scale. In particular, pricing community plugins requires seeing every registered command and its
current price. Operators also need to see whether the economy is inflating: how much money each source creates and
how much each sink removes. See [currency system](./2026-12-14-currency-system.en.md).

## Proposal

### Package

`packages/plugin/currency-webui` → `chatluna-plugin-currency-webui`, plugin `chatluna-currency-webui`. It is a
dual-face package like the v2 `*-webui` packages:
- server code in `src/`
- browser code in `client/`
- wire types shared through `src/types.ts`
- `client/locales/{zh,en}.yml` registered through the locale API

The client entry registers with `ctx.chatluna_webui.addEntry({ baseUrl: import.meta.url, source: '../client/index.ts', bundle: '../dist/client.js' })`.

`inject: ['chatluna_currency', 'chatluna_webui', 'chatluna_config', 'koishi', 'permissions']`. The top-up section
mounts with `ctx.inject(['chatluna_currency_topup'], …)` and its tab appears only when that service exists.

The page is built from `@chatluna/ui-kit`, `SchemaForm` and catalog components, with no hand-rolled controls.
Mutations are WebUI actions guarded with `actionSubject` and the permission `currency.manage`; reads need
`currency.view`. Every admin write records `source: 'admin:webui'` and `reason` including the WebUI user.

### Route and tabs

`/currency/:tab?`:

- **Overview**
  - Circulating supply per currency and scope (`user:` accounts only).
  - Open holds (count and amount).
  - Faucets versus sinks: settled amounts grouped by `source` over 1, 7 or 30 days.
  - A `currency.overview` dashboard widget shows the headline numbers.
- **Accounts**
  - Search by Koishi user (name, platform id) or by raw account (`sys:tax`).
  - Balances by scope and currency.
  - Grant and set with a required reason; the account's recent entries are listed below.
- **Prices**
  - Every command in `ctx.koishi.commander._commandList` (as the v2 commands HTTP route reads it).
  - Each shows its effective price and origin (`config`, `plugin`, or none) and whether it has a `free` option.
  - Edits write `prices` on the `chatluna-currency` entry through `chatluna_config.save`, without restarting the
    service (see the ledger note).
- **Ledger**
  - Filter entries by status, account, currency, scope, source and time.
  - Refund a `held` entry, reverse a `settled` one (compensating entry), and open all legs sharing a `ref`.
- **Top-ups** (only with the top-up service)
  - Orders filtered by status and provider, with the stored payload.
  - `rejected` orders: assign the account or sku, then credit (`resolve`). Stuck `paid` orders: retry.
  - Products edited through `SchemaForm` on the top-up config.

Live counters refresh through `ctx.chatluna_webui.state('currency.*')`, refreshed on `currency/change` and
`currency/topup`, throttled to once per second.

### Build

Lunarium has no WebUI client pipeline yet. This package needs `@chatluna/ui-client/yakumo` and Vite in the root
`yakumo.yml`/devDependencies, and the v2 `@chatluna/ui-*` packages resolvable (published or linked). Add that before
the first client file.

## Alternatives considered

- **Configure prices only on the plugin config page.** Rejected: it cannot list commands from other plugins or show
  where an effective price comes from.
- **Query the database directly from the page's routes.** Rejected: reads go through `chatluna_currency.entries` and
  `chatluna_currency_topup.orders`, so the page cannot drift from the services' invariants.
- **One permission for everything.** Rejected: support staff may need to read the ledger without being able to mint
  money.

## Acceptance criteria

- The Prices tab lists commands from every loaded plugin with effective price and origin. Saving a price takes effect
  on the next execution and does not refund open holds.
- Accounts can be found by Koishi user or raw account; grant and set require a reason and appear in the ledger.
- The Ledger tab filters, refunds `held` and reverses `settled` entries; a reversed entry links to its compensation.
- The Overview totals match the ledger for a seeded test database.
- The Top-ups tab is absent without the top-up service, and resolves a `rejected` order into a credit when present.
- Users without `currency.manage` see no mutation controls, and the server rejects their actions.
- zh and en locales cover every visible string.

## Risks

- **Build prerequisites** (see Build) block this package until v2 UI packages are reachable from Lunarium.
- **`_commandList` is Koishi-internal.** It is already used by v2 and may change on upgrade.
- **Large ledgers.** The overview aggregates must use indexed range queries (`createdAt`, `source`) or a daily rollup
  like `chatluna_usage_daily` once tables grow.
