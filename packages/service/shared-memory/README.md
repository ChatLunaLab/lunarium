# chatluna-plugin-shared-memory

Explicit multi-bot shared memory and character impressions for ChatLuna v2.

## Features

- **Explicit sharing groups**: Choose exact participating bots (`platform:selfId`), target scope (`explicit` guild/DM list or `all-matched`), and granular sharing toggles (`memory`, `characterMemory`, `impression`). Bots outside a group remain strictly isolated.
- **Failover continuity without merging raw histories**: Hooks cleanly into `@chatluna/memory` (`memory/resolve-scope`) and `@chatluna/engine-character` (`character/resolve-chat-memory`, `character/resolve-person`) via Cordis 4 waterfalls. Disposing the plugin immediately restores isolated per-bot storage.
- **Explicit cross-account user bindings**: Map per-bot openids or cross-platform accounts to one canonical person identity without ever guessing by nickname or leaking platform/tool permissions.
- **Conflict-previewed adoption**: Inspect existing per-bot memories and character profiles before adopting them into a sharing group, with explicit merge strategies (`merge-keep-target`, `merge-keep-source`, `replace`).
