# Agent Note: Multi-bot operations plugin pack (shared memory #601 + platform requests #620)

Status: implemented

## Problem

Multi-bot deployments in ChatLuna v2 had two major operational gaps:

1. **Multi-bot shared memory & impressions (#601)**: Default routes and conversation keys embed `selfId`, so failing over from primary Bot A to backup Bot B broke continuity for conversation memories, character chat memory, and per-bot openid impressions. Legacy data adoption also requires dry-run conflict previews without silent overwrites or permission leakage.
2. **Platform request review UX & per-bot routing (#620)**: The built-in `platform-requests` plugin required manually crafting raw Satori route keys and only allowed one global destination per request kind across all bots.

Both capabilities are optional operational features that fit best as modular plugins inside `lunarium`, bundled together via a `chatluna.bundle` pack.

## Decision

Added four packages in `lunarium` forming the multi-bot operations pack:

1. **`packages/service/shared-memory` (`chatluna-plugin-shared-memory`)**:
   - Provides `chatluna_shared_memory` managing explicit bot sharing groups and explicit cross-account user identity bindings (config + optional DB tables `chatluna_shared_memory_groups` and `chatluna_shared_memory_bindings`, never guessing by nickname).
   - Attaches non-invasively via Cordis 4 waterfall/bail hooks (`memory/resolve-scope`, `character/resolve-chat-memory`, `character/resolve-person`, and opt-in `chat/resolve-bot`); disabling the plugin immediately restores isolated per-bot behavior.
   - Exposes conflict-previewed adoption APIs (`previewAdoption` / `adoptChatData`, `previewBindingAdoption` / `adoptBindingData`), live bot picker schema (`shared-memory:bots`), and owner-only Koishi commands (`shared-memory.list` / `.preview` / `.adopt`).
2. **`packages/plugin/shared-memory-webui` (`chatluna-plugin-shared-memory-webui`)**:
   - Dual-face WebUI plugin mounted at `/shared-memory/:tab?` with tabs for Sharing Groups, User Bindings, and Data Adoption, displaying shared-member impact notices, conflict previews, and explicit strategy controls.
3. **`packages/plugin/platform-requests` (`chatluna-plugin-platform-requests`)**:
   - Extracted from core and upgraded with `chatluna_platform_requests` service (live pending list, DB + config rules, destination options), dynamic pickers (`platform-requests:bot`, per-row `platform-requests:destination` via `SchemaResolver` `path`, built-in `owner` DM sentinel), per-bot priority + `*` fallback rules, instant actions (`approve` / `reject` / `ignore`) alongside AI review (`agent` + `handle_request`), `platform-requests/before-handle` veto hook, and legacy `destinations` migration.
   - The destination union carries `role('platform-requests:destination')`, and each option puts `group` (`owner` / `direct` / `guild`), `title`, `detail` and the routing peer store's `avatar` in `meta.extra`; without a WebUI extension it still renders as a plain select. The request-kind and action option labels are localized through the config i18n `$inner` lists, because Schemastery reads union option labels by position only.
4. **`packages/plugin/platform-requests-webui` (`chatluna-plugin-platform-requests-webui`)**:
   - Dual-face WebUI plugin at `/platform-requests/:tab?`, grouped alongside `shared-memory-webui` in a dedicated "Multi-Bot" sidebar section (`group: 'multibot'`, `groupTitle`), providing live Pending Requests approval, visual Rules management, and Dashboard attention cards.
   - Lazily registers the SchemaForm extension `DestinationField` (via `registerReactFormExtension` from `@chatluna/ui-client/client` + `lazySlot`) for the `platform-requests:destination` role, sharing `DestinationPicker` with the Rules tab's `RuleDialog`: a searchable `@chatluna/ui-kit` `Picker` grouped as Owner DM / Direct chats / Group chats / Manual entry, showing peer avatars on items and the trigger (falling back to the group icon). The role name is inlined as a string so the client bundle does not pull in server code.
5. **`packages/pack/multibot` (`chatluna-plugin-multibot-pack`)**:
   - Code-free `chatluna.bundle` pack (`cordis.exports: { ".": null }`) grouping all four plugins for one-click Market installation.

## Alternatives considered

1. **Combine shared memory and platform requests into a single monolithic plugin**: Rejected — the two concerns are orthogonal; keeping them separate while shipping `chatluna-plugin-multibot-pack` gives users both modularity and one-click installation.
2. **Auto-link cross-account impressions by matching nicknames**: Rejected — nicknames collide and can be spoofed; explicit administrator bindings preserve strict identity and permission boundaries.

## Consequences

- Registered the new packages in `lunarium/tsconfig.json` and `lunarium/README.md`, and added `lunarium/vitest.config.ts` so `.yml`-importing plugins run cleanly under Vitest.
- Verified all three code packages via `tsc -b`, `yakumo build`, `oxlint`, `@chatluna/ui-client` browser bundling, and Vitest (10/10 passing).
