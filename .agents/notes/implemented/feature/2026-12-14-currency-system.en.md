# Agent Note: Currency system

Status: implemented

## Problem

Admins want to price any official or community command without editing that plugin, and ChatLuna v2 has no
currency service. The Koishi options do not hold up: `koishi-plugin-monetary` charges in `command/before-execute`
with a read-then-write race and never refunds; `koishi-plugin-currency` refunds on `command-error`, which Koishi does
not await, which misses checker aborts, and which has no boot reconciliation.

The first draft (`chatluna_v2_cordis/standalone/.claude/货币服务.md`) solved the charge lifecycle. The RFC in
ChatLunaLab/v2-mirror#320 and its gist then asked for currency groups, per-guild scopes, system accounts,
pre-authorised settle with an actual amount, atomic transfer/exchange and hooks. On top of that the system now needs a
WebUI and real-money top-ups that other plugins can react to. This note fixes the package split and every decision
that crosses packages; each package has its own note.

## Proposal

### Principle

The core is a two-phase ledger (hold → settle / refund) plus one atomic multi-leg write. Sign-in rewards, periodic
resets, coupons, exchange rates, shops, inventories and leaderboards are separate plugins built on its primitives and
events.

### Packages

| Path | npm | Plugin | Service | Role |
| --- | --- | --- | --- | --- |
| `packages/service/currency` | `chatluna-plugin-currency` | `chatluna-currency` | `chatluna_currency` | Ledger, command pricing, user commands |
| `packages/service/currency-topup` | `chatluna-plugin-currency-topup` | `chatluna-currency-topup` | `chatluna_currency_topup` | Provider registry, orders, webhook route, top-up events |
| `packages/plugin/currency-topup-webhook` | `chatluna-plugin-currency-topup-webhook` | `chatluna-currency-topup-webhook` | — | Generic HMAC-signed webhook provider |
| `packages/plugin/currency-webui` | `chatluna-plugin-currency-webui` | `chatluna-currency-webui` | — | WebUI page |
| `packages/plugin/currency-checkin` | `chatluna-plugin-currency-checkin` | `chatluna-currency-checkin` | — | Daily check-in rewards |
| `packages/pack/currency` | `chatluna-plugin-currency-pack` | — | — | Plugin pack installing all five packages together |

Dependencies point one way: `currency-topup-webhook → currency-topup → currency`, `currency-webui → currency`
with an optional `currency-topup` section, and `currency-checkin → currency`.
Each sibling dependency is declared in `peerDependencies`, so every consumer shares one root copy of each package
and the plugin pack installs them together ([Currency pack](./2026-12-15-currency-pack.en.md)). Nothing depends on a `plugin/` package. Later providers (Afdian, EPay,
Stripe) are new `packages/plugin/currency-topup-<provider>` packages. All packages are MIT and target the ChatLuna v2
pre-release like the rest of Lunarium.

### Decisions shared by all packages

1. **Accounts are namespaced strings.** `user:<koishi uid>` for people (Koishi bindings already merge platform
   accounts into one uid), `sys:<name>` for system accounts such as `sys:tax` or `sys:jackpot`, and any other
   `<namespace>:<id>` a plugin claims (for example `shop:<id>`). Format: `^[a-z][a-z0-9_-]*:\S+$`. Leaderboards filter
   on `user:`.
2. **Amounts are safe integers.** Public API arguments are always positive. Ledger rows are signed: positive means
   money into the account, negative means money out. Core has no floats and no exchange rates.
3. **Currencies are free-form strings** (`default`, `daily_free`, `stock:AAPL`), created on first write. A currency
   group is an ordered list in config, spent front to back.
4. **Scope is its own column, not a name prefix.** `''` is global, `guild:<platform>:<guildId>` is one guild,
   `alliance:<name>` is a set of guilds. Core takes `scope` as an explicit option; only command pricing derives it
   from a session.
5. **Idempotency keys.** Credit-type writes (`gain`, `transfer`, `exchange`, `set`) accept a `key`, unique in the
   ledger. Top-ups use it together with their own permanent order table.
6. **Events are in-process.** They are emitted after commit; listener failures are logged and never roll back the
   write. Names follow the v2 convention: `currency/before-charge`, `currency/change`, `currency/before-topup`,
   `currency/topup`, `currency/topup-rejected`. A crash between commit and emit loses that event; consumers that need
   exact state re-read the ledger or the orders.
7. **Command pricing requires `command/after-execute`** from the v2 patchbay patch of `@koishijs/core`. Without it,
   pricing does not install.
8. **Out of scope:** `monetary` compatibility, several ChatLuna instances on one database, exchange rates in core,
   inventories.

### How the RFC (#320) is resolved

| RFC item | Decision |
| --- | --- |
| Native multi-currency, no registry | Kept |
| Currency groups with `breakdown` | Kept; group names allowed only where money is spent or read |
| Scope by name prefix | Changed to a `scope` column |
| Signed integer uid, `≤ 0` system | Changed to namespaced strings |
| Ledger sign = human intuition | Kept: positive in, negative out |
| `settle(actualAmount)` | Kept; actual above the held amount is a `RangeError` |
| `transfer` with tax, `exchange` | Kept; both are thin wrappers over one multi-leg commit |
| `before-charge` / `after-change` hooks | Kept as `currency/before-charge` and `currency/change` |

## Alternatives considered

- **New `packages/currency/` category.** Rejected: Lunarium keeps its `service/`, `plugin/` and `adapter/` split.
- **Pricing as a separate plugin.** Rejected: pricing commands is the main use case, and a separate package only
  adds wiring.
- **One package for everything.** Rejected: top-ups bring a public HTTP route, an order table and provider secrets
  that most bots do not need.
- **Signed integer uids with negative system accounts.** Rejected: magic numbers, and they do not fit callers
  outside Koishi sessions.
- **Scope as a currency-name prefix.** Rejected: parsing is ambiguous once names contain `:` and groups are involved.
- **Durable event outbox.** Rejected for v1. Where money is at stake, durability comes from the order table and
  idempotency keys instead.

## Acceptance criteria

- The six package folders exist under the paths above, and each has its own note.
- Each package note's acceptance criteria are met.
- End to end: a signed webhook credits exactly once even when delivered twice or when the process restarts between
  steps; a priced command charges once and is refunded on abort, error or crash; the WebUI shows all of it.

## Risks

- **Unpublished v2 dependencies.** `@chatluna/ui-kit`, `ui-schema-form`, `ui-server`, `server`, `permission` and
  `schema` are not on npm yet, so Lunarium needs a published v2 or workspace linking to build these packages.
- **WebUI build.** Lunarium's `yakumo.yml` has no `@chatluna/ui-client/yakumo` / Vite client pipeline yet.
- **Core patch.** `command/after-execute` widens the `@koishijs/core` patch that must move with every Koishi upgrade.
- **Real money.** Payment licensing and virtual-currency rules are the operator's responsibility; the top-up README
  must say so.
- **Lossy events.** In-process events are not a source of truth.
