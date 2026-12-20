# Agent Note: Currency check-in

Status: implemented

## Problem

`packages/plugin/currency-checkin` (`chatluna-plugin-currency-checkin`, plugin `chatluna-currency-checkin`) exists and is a member of the [currency pack](./2026-12-15-currency-pack.en.md), but no note records its behaviour. Daily check-in is the first income source most bots turn on, so its reward rule, its day boundary and its duplicate protection need to be fixed in writing before the pack ships it as a default member.

## Proposal

The plugin is a thin consumer of the ledger. It holds no balance of its own and is built only on `chatluna_currency` primitives ([currency system](./2026-12-14-currency-system.en.md)).

- **Injection:** `chatluna_currency`, `model` and `database`. Ledger types come from a type-only import of `chatluna-plugin-currency`, which becomes a peer dependency under the currency pack note. Commands register from `src/commands.ts` via `ctx.inject(['koishi'], ...)`; if the injected context has no `ctx.command`, it logs an error instead of silently skipping registration.
- **Command:** registered with `ctx.command('chatluna.currency.checkin')` on the injected Koishi context, with aliases `签到`, `checkin` and `signin`.
  - The account is `user:<koishi uid>`. A session without a user id replies `.no-user`.
  - The scope comes from `chatluna_currency.resolveSessionScope(session)`, so check-in follows the ledger's global, per-guild or alliance scope setting.
  - Replies use `.already`, `.success` and `.success-bonus` from `src/locales/{zh,en}.yml`.
- **Day boundary:** the date key is `YYYY-MM-DD` in `config.timezone` (default `Asia/Shanghai`), computed by `formatDateInTimeZone`. An invalid time zone falls back to the UTC date.
- **Reward:**
  - `base` is a uniform integer in `[minReward, maxReward]` (`crypto.randomInt`); the bounds are swapped when inverted and clamped to at least 1.
  - On a streak above 1 day, `bonus = min((streak - 1) × streakBonus, maxStreakBonus)`.
  - A streak continues when the previous record's date is yesterday, else it restarts at 1.
- **Credit:** one `gain` with:
  - `currency: config.currency` or the ledger's `defaultCurrency`;
  - `scope`;
  - `source: 'checkin'`;
  - `key: checkin:<scope>:<account>:<date>`.

  The ledger's unique idempotency key makes a second check-in on the same day a no-op even under concurrent commands. A `false` result is reported as "already checked in".
- **State:** the table `chatluna_currency_checkin` has primary key `(account, scope)` and columns `lastDate`, `streak`, `total` and `updatedAt`. It is written after the credit commits.
- **Config defaults:** `currency: ''`, `minReward: 10`, `maxReward: 50`, `streakBonus: 2`, `maxStreakBonus: 20`, `timezone: 'Asia/Shanghai'`.
- **API:** `performCheckin(ctx, config, account, scope?, now?)` is exported for tests and for other plugins that offer check-in through another entry point (WebUI, a button). It returns `CheckinResult`.

## Alternatives considered

- **Check-in inside the ledger package.** Rejected by the currency system principle: sign-in rewards, resets and shops are separate plugins built on ledger primitives.
- **A per-day row table instead of one row per account and scope.** Rejected. The streak needs only the last date, and the ledger already keeps every credit as an entry with `source: 'checkin'`.
- **Fixed rewards only.** Rejected. Setting `minReward = maxReward` already gives a fixed amount.
- **Server-local midnight.** Rejected. Bots often run in UTC containers for users in another zone, so the zone is configurable.

## Acceptance criteria

- `tests/checkin.test.ts` keeps its current cases: one reward per day with the duplicate blocked, the capped streak bonus and its reset after a missed day, and per-guild scope isolation.
- It gains three cases:
  - every reward falls in `[minReward, maxReward]` plus the bonus;
  - the date key flips at midnight in `config.timezone`, not UTC;
  - two concurrent calls credit once.
- A crash between the ledger credit and the state write is covered by the risk below and documented in the README.

## Risks

- **State written after the credit.** If the process dies after `gain` commits but before the `chatluna_currency_checkin` write, today's reward is paid but `lastDate` stays on the previous day. A retry the same day finds the idempotency key and reports "already checked in" without fixing the row, and tomorrow's streak restarts at 1. Moving the state write before the credit, or deriving the streak from the ledger's `checkin` entries, would close the gap. It is left as is because the window is one database round trip and the only loss is a streak.
- **Ledger reasons are Chinese literals** (`每日签到`, `第 N 天连续签到`). The WebUI shows them as entered. Localizing them needs a locale-aware reason field in the ledger, which is out of scope.
