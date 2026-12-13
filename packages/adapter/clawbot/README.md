# @chatluna/platform-wechat

Personal WeChat as a real satori platform, the way the `@satorijs/*` adapters are built:
`WeChatBot extends Bot` in `src/bot.ts` registers itself into `ctx.bots` when the entry's `apply`
runs, and the wire code sits behind it in the same layers an upstream adapter uses.

- `src/bot.ts` — `WeChatBot` and its `Config`; owns the runtime state (cursor, per-user
  `context_token`) and turns one channel message into a session.
- `src/polling.ts` — `WeChatPolling extends Adapter`: the `getupdates` long poll, started by
  `Bot.start()` and stopped with the fiber. A dead token (`errcode: -14`) takes the bot offline
  with the reason `login-expired` instead of polling forever.
- `src/message.ts` — `WeChatMessageEncoder extends MessageEncoder`: `visit`/`flush` turn elements
  into channel items, uploading media on the way.
- `src/internal.ts` — `WeChatInternal`: one method per iLink path, over the host's http client
  (so its proxy, keep-alive and timeout settings apply).
- `src/types.ts` — every path, header and field name of the undocumented API, plus its constants.
- `src/decode.ts` / `src/read.ts` — inbound messages to elements, and the field guards that keep
  unknown JSON from being asserted into shape.

The channel is the iLink bot HTTP API. Every conversation is a `DIRECT` channel whose peer user id
is the WeChat user's id, so routing groups sessions per person and `session.isDirect` drives the
normal `privateChatWithoutCommand` activation path.

- **Inbound**: `text`, image, voice, file and video items become elements; voice prefers WeChat's
  own transcript, and media is downloaded and decrypted into a data URI. A quoted message becomes a
  `quote` element. Group messages and messages still being generated are dropped.
- **Outbound**: one item per message, exactly as `sendmessage` requires, so a reply with media
  becomes several messages in order. Inline markup flattens to plain text, and sending needs the
  `context_token` of that person's latest message — a person must message the bot before it can
  answer. There is no voice message of its own, so an audio element goes out as a file.
- **Runtime state**: the cursor and each person's `context_token` live in `data/adapter-wechat/<selfId>/state.json`.
  That file is not configuration and holds no login secret, so nothing of it belongs in `chatluna.yml`.
- **Scope**: ClawBot private chat only. The channel offers no groups, contacts, recall or voice
  sending, so the adapter does not pretend to.

Registration is by a `chatluna.yml` entry (`id: adapter-wechat, name: '@chatluna/platform-wechat'`),
usually written by the scan flow in the WebUI, not by hand.

## Config

| Field           | Default                        | Description                                                     |
| --------------- | ------------------------------ | --------------------------------------------------------------- |
| `selfId`        | —                              | The bot's WeChat id (`ilink_bot_id`) from the scan.             |
| `token`         | —                              | The iLink `bot_token`; a secret, stored as a `$credential` ref. |
| `baseUrl`       | `https://ilinkai.weixin.qq.com` | API host; the scan may return another one.                     |
| `pollTimeout`   | `35000`                        | Long-poll wait in ms for `getupdates`.                          |
| `retryInterval` | `5000`                         | Delay in ms before polling again after a failure.               |
| `headers`       | —                              | Extra request headers.                                          |
| `timeout`       | —                              | Per-request timeout in ms.                                      |
| `keepAlive`     | —                              | Whether to keep the connection alive.                           |
| `proxyAgent`    | —                              | Proxy server for every call.                                    |
