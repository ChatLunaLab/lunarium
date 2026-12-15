# Agent Note: Currency ledger service

Status: implemented

## Problem

The currency system needs one owner for balances. Concurrent charges must not overdraw an account. Every charge must
end settled or refunded, including across crashes. Plugins and admins need atomic transfer and exchange. Priced
commands must be billed without any cooperation from the command's author. See
[currency system](./2026-12-14-currency-system.en.md) for the package split and shared decisions.

## Proposal

### Package

`packages/service/currency` → `chatluna-plugin-currency`, plugin `chatluna-currency`, service `chatluna_currency`.
`inject: ['model', 'database', 'timer']`. The command subplugins mount with `ctx.inject(['koishi'], …)`, the same
pattern puppeteer's `restart` uses.

```
src/
  index.ts         Config, inject, apply
  config.ts
  service.ts       CurrencyService: public one-line methods
  ledger.ts        transactional core: legs, holds, settle/refund, keys
  recovery.ts      boot refund, expiry sweep, retention
  database.ts      model.extend
  types.ts         Entry, Charge, options, module augmentation
  plugins/
    pricing.ts     price resolution, before-execute / after-execute, help line
    commands.ts    chatluna.currency* commands
  locales/{zh,en}.yml
tests/
```

### Tables

```ts
// chatluna_currency_balance, primary [account, scope, currency]
interface Balance {
  account: string // 'user:42', 'sys:tax'
  scope: string // '' = global
  currency: string // always a concrete currency
  value: number // unsigned integer
  updatedAt: Date
}

// chatluna_currency_entry, primary id, unique key
interface Entry {
  id: string // UUIDv7
  key?: string // caller idempotency key
  ref?: string // shared by the legs of one transfer/exchange; on a reversal, the reversed entry id
  account: string
  scope: string
  currency: string // as requested: concrete or group name
  amount: number // signed: > 0 into the account, < 0 out of it
  breakdown?: Dict<number> // concrete currency → magnitude, only for group charges
  status: 'held' | 'settled' | 'refunded'
  source: string // 'command:draw', 'transfer', 'topup:webhook', 'admin:set'
  reason?: string
  boot: string // id of the service instance that opened the row
  detached: boolean
  expiresAt?: Date
  createdAt: Date
  closedAt?: Date
}
```

Every write other than a hold is one `settled` row per leg. A hold opens a `held` row with a negative amount. A settle
with `actual` below the held amount rewrites `amount` to `-actual` and returns the difference. A refund sets
`refunded` and returns everything. Closed rows older than `retention` are deleted; a deleted row's key stops
deduplicating, so callers that need permanent idempotency keep their own record (top-up orders do).

### API

```ts
interface Target { currency?: string; scope?: string } // defaults: config.defaultCurrency, ''
interface WriteOptions extends Target { source?: string; reason?: string }
interface Leg { account: string; currency: string; scope?: string; delta: number }

balance(account, target?): Promise<number> // group → sum of members
balances(account, scope?): Promise<Balance[]>
gain(account, amount, options?: WriteOptions & { key?: string }): Promise<boolean> // false = key already used
cost(account, amount, options?: WriteOptions): Promise<boolean> // false = insufficient or denied
hold(account, amount, options?: WriteOptions & { ttl?: number; session?: Session }): Promise<Charge | undefined>
charge(id): Promise<Charge | undefined> // reattach to an open hold of this instance
transfer(from, to, amount, options?: WriteOptions & { key?: string; tax?: number }): Promise<boolean>
exchange(legs: Leg[], options?: { source?: string; reason?: string; key?: string }): Promise<boolean>
set(account, value, options: WriteOptions & { key?: string }): Promise<void>
reverse(entryId, reason): Promise<boolean> // compensating row for a settled entry
entry(query: { id: string } | { key: string }): Promise<Entry | undefined>
entries(filter, page): Promise<{ rows: Entry[]; total: number }>

interface Charge {
  readonly id: string
  readonly account: string
  readonly amount: number // held magnitude
  readonly closed: boolean
  settle(actual?: number): Promise<boolean> // true = this call closed it
  refund(reason?: string): Promise<boolean>
  detach(ttl?: number): void
}
```

Rules, checked once at the service boundary:

- Amounts are positive safe integers; anything else is a `RangeError`. `settle(actual)` needs
  `0 ≤ actual ≤ amount`; a caller that may need more holds more up front.
- Group names are accepted only by `balance`, `hold` and `cost`. `gain`, `set`, `transfer` and `exchange` take
  concrete currencies; a group name there is a `TypeError`. A concrete currency may not share a name with a group.
- `transfer` with `tax` (rate in `[0, 1)`) moves `floor(amount × tax)` to `config.taxAccount` and the rest to the
  recipient; all legs share one `ref`.
- `cost` is `hold` followed by `settle`. `gain`, `transfer` and `set` are wrappers over the same multi-leg commit as
  `exchange`.

### Transactions

Every write runs inside one `ctx.database.transact`:

- **Debit:** `tx.set(balance, { account, scope, currency, value: { $gte: n } }, (row) => ({ value: $.sub(row.value, n) }))`.
  No matched row means insufficient funds; the transaction throws and rolls back, and the caller gets
  `false`/`undefined`. Concurrent holds cannot overdraw.
- **Credit:** upsert with `$.add`.
- **Group hold:** read the members' balances inside the transaction, plan the breakdown front to back, then apply
  guarded debits. If a concurrent write drains a member first, its guard fails and the whole hold fails, retried
  once.
- **Settle / refund:** guarded `tx.set(entry, { id, status: 'held' }, …)`. Money moves only when that update matched,
  so both are idempotent and mutually exclusive. A partial return goes back through `breakdown` in reverse order:
  the last member (typically the paid currency) first.

Requires a driver with transactions: SQLite, MySQL or PostgreSQL (MongoDB only as a replica set).

### Recovery

- Each service instance generates a `boot` id. On `Service.init` it refunds every `held` row with a different
  `boot` (`currency/change` kind `recover`). A plugin reload counts as a new instance; any `Charge` object still held
  by the old instance's callers then hits the status guard and does nothing.
- Undetached holds get `expiresAt = now + holdTimeout` (default 10 minutes) as a safety net for a missing
  after-execute. Detached holds use `ttl ?? detachTtl` (default 1 hour). A `sweepInterval` timer refunds expired
  holds (kind `expire`).
- A daily timer deletes closed rows older than `retention` (default 90 days).

### Events

```ts
// serial: listeners may change draft.amount (coupons, VIP) or return true to deny
'currency/before-charge'(draft: ChargeDraft): Awaitable<void | boolean>
interface ChargeDraft { account: string; scope: string; currency: string; amount: number; source: string; session?: Session }

// notify, after commit
'currency/change'(change: { kind: ChangeKind; entries: Entry[] }): void
type ChangeKind = 'gain' | 'hold' | 'settle' | 'refund' | 'expire' | 'recover' | 'transfer' | 'exchange' | 'set' | 'reverse'
```

`before-charge` runs inside `hold` (so also `cost`). A draft lowered to `0` makes the charge free: `hold` returns an
already closed `Charge` and writes no row. A denial resolves `hold` to `undefined` and `cost` to `false`.

### Command pricing (`plugins/pricing.ts`)

```ts
interface Price { amount: Computed<number>; currency?: string }
```

- Prices come from config `prices[commandName]` (written by the WebUI) first, then `Command.Config.price`, which is
  added through `ctx.schema.extend('command', …)` and module augmentation. The field is called `price`, not `cost`,
  so co-installed `monetary`/`currency` plugins do not charge a second time. Command options gain `free: boolean`;
  using one skips the charge.
- **Lifecycle.** A `ctx.before('command/execute')` listener runs after permission checks. It resolves the price with
  `session.resolve`, then holds with `source: 'command:<name>'` and attaches the result to `argv.charge`. If funds are
  insufficient, it aborts with `currency.insufficient` (price and balance). The patched core awaits
  `command/after-execute(argv, outcome)` in `finally`. On `aborted` or `error` the listener refunds; on `ok` it
  settles, unless the charge is detached or already closed. Listener errors are only logged.
- **Soft failure** is explicit: the action calls `argv.charge?.refund(reason)`. Returning any value counts as
  success. Long work that continues after the action returns calls `argv.charge.detach(ttl?)` and later
  `settle()`/`refund()`.
- **Patch detection.** If the runtime does not provide `command/after-execute` (the v2 patch exposes a
  `Symbol.for('chatluna.koishi.after-execute')` marker), pricing does not install and logs an error. It never charges
  without a way to settle.
- **Account and scope.** The account is `user:${session.user.id}`; sessions without `session.user` are free. Scope
  comes from `config.scope`: a guild listed in an alliance → `alliance:<name>`; else `guild` mode →
  `guild:<platform>:<guildId>`; else `''`. Private messages are always `''`.
- `help <command>` shows the effective price. Commands run through nested `session.execute` are charged on their own.

### Commands (`plugins/commands.ts`)

- `chatluna.currency [currency]`: your balance in the session's scope; `-a` lists every currency.
- `chatluna.currency.pay <user> <amount> [currency]`: only when `transfer.enabled`, taxed by `transfer.tax`.
- `chatluna.currency.grant <user> <amount> [currency]` and `chatluna.currency.set <user> <value> [currency]`: admin,
  gated by the usual `command:chatluna.currency.grant` permission (authority 4 by default).

### Config

```ts
interface Config {
  defaultCurrency: string // 'default'
  names: Dict<string> // display names, e.g. { default: '积分' }
  groups: Dict<string[]> // { default: ['daily_free', 'paid'] }
  scope: { mode: 'global' | 'guild'; alliances: Dict<string[]> } // alliance → ['onebot:123', …]
  prices: Dict<Price> // hidden; managed by the WebUI
  taxAccount: string // 'sys:tax'
  transfer: { enabled: boolean; tax: number } // false, 0
  holdTimeout: number // Time.minute * 10
  detachTtl: number // Time.hour
  sweepInterval: number // Time.minute
  retention: number // Time.day * 90
}
```

Editing `prices` must not restart the service, because a restart refunds open holds as a new instance. Pricing reads
`prices` through a live config update. If Cordis 4 cannot accept a partial config update without reloading,
`prices` moves to a `chatluna_currency_price` table; this is decided at implementation time.

## Alternatives considered

- **Read-then-write `cost` (monetary).** Rejected: concurrent calls can both pass the balance check.
- **Refund only on `command-error`.** Rejected: not awaited, misses checker aborts, no boot reconciliation.
- **Refund-only API, plugins own atomicity.** Rejected; `hold` remains the primitive underneath.
- **Refund when the action returns nothing.** Rejected: a heuristic that refunds commands that deliberately stay
  silent.
- **Wrap `_actions` on `command-added` instead of patching core.** Rejected: misses checker aborts and depends on
  internals that are no more stable than the patch.
- **`settle(actual)` clamps above the held amount.** Rejected: a silent clamp hides billing bugs.
- **Separate `transfer` and `exchange` implementations.** Rejected: one multi-leg commit covers both.
- **Scope as part of the currency name.** Rejected; see the system note.

## Acceptance criteria

- Parallel holds against one balance never take it below zero.
- A priced command charges once: refunded when a later checker aborts or the action throws, settled when the action
  returns a value.
- `argv.charge.refund()` inside the action refunds; a second `settle`/`refund` does nothing and returns `false`.
- A group charge splits front to back and records `breakdown`; `settle(actual)` returns the difference last member
  first; a refund restores each member exactly.
- A detached charge stays `held` after the action returns and closes on `settle()`/`refund()` or `ttl` expiry.
- After a simulated restart (new boot id), every old `held` row is refunded exactly once.
- `transfer` with tax and a multi-leg `exchange` either apply every leg or none; a reused `key` applies nothing.
- `free` options are not charged; insufficient funds abort with `currency.insufficient` and change nothing.
- `currency/before-charge` can lower, zero or deny a charge; `currency/change` fires once per committed write.
- For every (account, scope, concrete currency) the balance equals the signed sum of its `held` and `settled` rows
  in tests (no retention).
- `help <command>` shows the effective price.

## Risks

- **Crash after the work but before settling** refunds the user. This favours the user on purpose; commands with
  irreversible side effects call `argv.charge.settle()` early.
- **Contention on group holds** can report insufficient funds that a retry would have found; one retry is built in.
- **Several instances on one database** would refund each other's holds. A shared database requires
  `(instance, boot)` instead of `boot`.
- **Patch maintenance** for `command/after-execute` on every Koishi upgrade.
- **No Koishi user**: WebUI or schedule-driven executions have no `session.user` and are never charged.
