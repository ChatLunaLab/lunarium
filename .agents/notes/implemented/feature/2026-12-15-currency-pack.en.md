# Agent Note: Currency plugin pack

Status: implemented

## Problem

The currency system is five packages ([currency system](./2026-12-14-currency-system.en.md)):

| Path | npm | Requires | Implements |
| --- | --- | --- | --- |
| `packages/service/currency` | `chatluna-plugin-currency` | `model`, `database`, `timer`; optional `koishi` | `chatluna_currency` |
| `packages/service/currency-topup` | `chatluna-plugin-currency-topup` | `chatluna_currency`, `model`, `database`, `server`; optional `koishi`, `timer` | `chatluna_currency_topup` |
| `packages/plugin/currency-topup-webhook` | `chatluna-plugin-currency-topup-webhook` | `chatluna_currency_topup` | — |
| `packages/plugin/currency-webui` | `chatluna-plugin-currency-webui` | `chatluna_currency`, `chatluna_webui`, `chatluna_config`, `koishi`, `permissions`; optional `chatluna_currency_topup` | — |
| `packages/plugin/currency-checkin` | `chatluna-plugin-currency-checkin` | `chatluna_currency`, `model`, `database`, `koishi` | — |

The decision to keep separate packages stands: top-ups bring a public route, an order table and provider secrets that most bots do not need. Separate packages have a cost, though:

- A user has to find each package in the market and install them in the right order.
- Each package lists its siblings under `dependencies` (`workspace:^`), so an npm install nests a private copy of `chatluna-plugin-currency` under every package that uses it. `currency-topup` value-imports `assertAccount`, `uuidv7` and the other ledger helpers, and `currency-topup-webhook` value-imports the `TopupError` class from `currency-topup`. Two copies of `currency-topup` make `instanceof TopupError` fail across them, and two copies of the ledger helpers can drift apart.
- The market shows only root dependencies, so nested copies are invisible and cannot be updated.
- The v2 layout rule (standalone `.agents/notes/proposed/architecture/2026-12-13-plugin-packages-and-profiles.en.md`) allows a plugin to depend on another plugin service only through `peerDependencies`.

ChatLuna v2 plugin packs (`chatluna.bundle`) install several packages as root dependencies and mount them in one plugin group. Standalone's plugin packs v2 note (`.agents/notes/proposed/feature/2026-12-15-plugin-packs-v2.en.md`) adds per-member `required`, `optional`, `version` and `description`, and a member picker in the install dialog.

## Proposal

### Pack package

Add `packages/pack/currency`, published as `chatluna-plugin-currency-pack`. The `chatluna-plugin-` prefix is required because `registry-source` collects only `@chatluna/*` and `chatluna-plugin-*` names. The `packages/*/*` workspace glob already covers the new `pack/` folder.

```json
{
  "name": "chatluna-plugin-currency-pack",
  "version": "0.1.0",
  "type": "module",
  "files": ["README.md"],
  "peerDependencies": { "chatluna": "^2.0.0-alpha.0", "cordis": "^4.0.0-rc.12" },
  "cordis": {
    "exports": { ".": null },
    "description": { "zh": "货币系统插件包：账本、签到、WebUI，以及可选的真实充值。", "en": "Currency system pack: ledger, check-in, WebUI and optional real-money top-ups." }
  },
  "chatluna": {
    "category": "service",
    "bundle": [
      { "name": "chatluna-plugin-currency", "version": "^0.1.0", "required": true },
      { "name": "chatluna-plugin-currency-checkin", "version": "^0.1.0" },
      { "name": "chatluna-plugin-currency-webui", "version": "^0.1.0" },
      { "name": "chatluna-plugin-currency-topup", "version": "^0.1.0", "optional": true },
      { "name": "chatluna-plugin-currency-topup-webhook", "version": "^0.1.0", "optional": true, "disabled": true }
    ]
  }
}
```

- The pack has no code, no `tsconfig.json` and no `lib/`, and it is not a reference in the root `tsconfig.json`. Its `README.md` lists the members, explains which ones need which ChatLuna services, and repeats the real-money warning from the top-up README.
- Member states:
  - the ledger is required;
  - check-in and WebUI are default;
  - top-up and the webhook are optional.
- Checking the webhook selects and locks top-up, because the webhook requires `chatluna_currency_topup` and top-up is the member that implements it.
- The webhook starts disabled (`disabled: true`): its `secret` is `.required()` in its schema, so it cannot start until the operator fills it in.
- WebUI only optionally needs top-up, so it never pulls top-up in.
- The members' own `cordis.description` supplies each row's text, so the pack declares no `description` overrides.
- Every member range is `^0.1.0`. The pack version is bumped together with any member range change, so a pack update is what moves members to a new minor.
- The pack is published to npm and reaches the market through the remote ChatLuna registry. It is not a built-in offline pack and does not declare `onboarding`, so `/setup` does not list it.

### Sibling dependencies become peers

In every currency package, each sibling moves from `dependencies` to `peerDependencies` (`^0.1.0`), and the `workspace:^` request moves to `devDependencies` for the monorepo build:

| Package | Peer on |
| --- | --- |
| `currency-topup` | `chatluna-plugin-currency` |
| `currency-topup-webhook` | `chatluna-plugin-currency-topup` |
| `currency-webui` | `chatluna-plugin-currency`; `chatluna-plugin-currency-topup` with `peerDependenciesMeta.optional`, since the import is type-only |
| `currency-checkin` | `chatluna-plugin-currency` (type-only) |

The pack installs every selected member as a root dependency, so each peer is satisfied by the one root copy. A user who installs one member by hand gets the market's existing peer warning (standalone `2026-10-22-install-peer-warnings` note) and the service tree's missing-service hint.

### Repository

- The root `README.md` gains a `### Packs` section that lists the pack, and lists the five members under `Services` and `Plugins`.
- The currency system note lists the check-in package and the pack.
- The check-in plugin gets its own note ([currency check-in](./2026-12-15-currency-checkin.en.md)).

## Alternatives considered

- **One package with `cordis.exports` subpaths.** Rejected by decision. Top-ups would ship their route and order table to every bot, and the package split in the currency system note would be undone.
- **Keep sibling `dependencies` and let the pack sit on top.** Rejected. npm still nests private copies under each member, `TopupError` identity breaks, and the market cannot see or update the nested copies.
- **Make the pack a built-in offline pack in standalone `BUILTIN_BUNDLES`.** Rejected. The currency system is a community-scale feature in Lunarium, not part of onboarding. A remote pack updates on its own release cycle.
- **Default-check top-up.** Rejected. Top-up opens a public HTTP route and needs a payment provider, so it stays opt-in.
- **Mount the webhook enabled.** Rejected. Its required `secret` would make the first start fail validation.

## Acceptance criteria

- `packages/pack/currency/package.json` matches the manifest above. `README.md` exists, and `yarn yakumo build` skips the pack without error.
- No currency package lists a sibling under `dependencies`. Each one declares the peers in the table, and `yarn install` and `yarn typecheck` pass in Lunarium.
- With the standalone plugin packs v2 market:
  - installing the pack with defaults adds `currency`, `currency-checkin` and `currency-webui` as root dependencies in one plugin group;
  - checking the webhook adds `currency-topup` and `currency-topup-webhook`, with the webhook entry disabled;
  - unchecking WebUI on the installed pack removes only the WebUI entry and package.
  - on the plugin settings page, the pack's node enables and disables all of its members as one unit, and its page shows the pack controls instead of a Config form.
- The registry index lists `chatluna-plugin-currency-pack` with its `bundle` and the `service` category.

## Risks

- **Markets without plugin packs v2** ignore `required` and `version` and still install every optional member, disabled. The pack works there, just less precisely.
- **Peer dependencies need a root install.** A manual `npm install chatluna-plugin-currency-topup` without the ledger fails at service injection rather than at install. The peer warning and the service tree report it.
- **Range drift.** A member release outside `^0.1.0` is not picked up until the pack is republished. That is the intent, but the pack must be released together with member minors.
- **Release dependency.** The pack is only useful once all five members are published. The members stay unpublished until the v2 UI packages they build against are reachable from Lunarium (see the currency system note's risks).
