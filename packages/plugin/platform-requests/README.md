# chatluna-plugin-platform-requests

Per-bot platform request handling (friend requests, group invitations, and group join applications) for ChatLuna v2.

## Features

- **Dynamic bot & destination pickers**: Select bots (`platform:selfId` or `*`) and review conversations (known sessions via `ctx.chat.places()`, `owner` DM auto-resolved from `permissions.owners()`, or manual route key fallback) directly in Settings.
- **Per-bot rules with fallback**: Bot-specific rules take priority over `*` rules, with optional applicant comment filtering (`substring` or `/regex/`).
- **AI review & instant rules**: Supports waking an AI review session (`handle_request` tool, always executing on the receiving bot) as well as Koishi `verifier`-style instant `approve` / `reject` / `ignore` rules.
- **Hookable lifecycle**: Emits `platform-requests/before-handle` (`serial` veto) before rule matching and `platform-requests/settled` after settlement.
- **Legacy compatibility**: Automatically migrates old `destinations: { friend, guildInvite, guildMember }` configs into fallback `*` rules.
