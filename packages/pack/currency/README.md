# Currency Pack (`chatluna-plugin-currency-pack`)

Plugin pack for the ChatLuna currency system: two-phase ledger, daily check-in, WebUI management console, and optional real-money top-up services.

## Members

| Package | Mode | Required ChatLuna Services | Optional Services | Role |
| --- | --- | --- | --- | --- |
| `chatluna-plugin-currency` | Required | `model`, `database`, `timer` | `koishi` | Two-phase ledger, currency groups & scopes, atomic transfer/exchange, command pricing |
| `chatluna-plugin-currency-checkin` | Default | `chatluna_currency`, `model`, `database`, `koishi` | — | Daily check-in rewards with random ranges, streak bonuses, and per-group scope |
| `chatluna-plugin-currency-webui` | Default | `chatluna_currency`, `chatluna_webui`, `chatluna_config`, `koishi`, `permissions` | `chatluna_currency_topup` | WebUI management console for balances, pricing, ledger audit, and top-up orders |
| `chatluna-plugin-currency-topup` | Optional | `chatluna_currency`, `model`, `database`, `server` | `koishi`, `timer` | Real-money top-up orders, provider registry, public webhook routing, reconciliation |
| `chatluna-plugin-currency-topup-webhook` | Optional (starts disabled) | `chatluna_currency_topup` | — | Generic HMAC-SHA256 signed webhook top-up provider (requires configuring `secret` before enabling) |

Selecting `chatluna-plugin-currency-topup-webhook` automatically includes and locks `chatluna-plugin-currency-topup`.

## Compliance Notice

Selling virtual currency for real money is regulated in many regions. Operators are solely responsible for payment licensing, taxation, and local virtual-currency compliance when enabling top-up plugins.
