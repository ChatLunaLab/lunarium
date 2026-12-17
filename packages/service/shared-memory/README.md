# chatluna-plugin-shared-memory

Explicit multi-bot shared memory and character impressions for ChatLuna v2.

## Features

- **Explicit sharing groups**: Choose exact participating bots (`platform:selfId`), target scope (`explicit` guild/DM list or `all-matched`), and granular sharing toggles (`memory`, `characterMemory`, `impression`). Bots outside a group remain strictly isolated.
- **Failover continuity without merging raw histories**: Hooks cleanly into `@chatluna/memory` (`memory/resolve-scope`) and `@chatluna/character` (`character/resolve-chat-memory`, `character/resolve-person`) via Cordis 4 waterfalls. Disposing the plugin immediately restores isolated per-bot storage.
- **Unified & explicit cross-account user bindings**: Automatically inherits linked cross-bot / cross-platform accounts from `@chatluna/identity` (`/link` and WebUI Owners), and supports explicit administrator overrides without ever guessing by nickname or leaking platform/tool permissions.
- **Conflict-previewed adoption**: Inspect existing per-bot memories and character profiles before adopting them into a sharing group, with explicit merge strategies (`merge-keep-target`, `merge-keep-source`, `replace`).
