# Currency Top-up: Signed Webhook (`chatluna-plugin-currency-topup-webhook`)

Generic HMAC-SHA256 signed webhook top-up provider for `chatluna-plugin-currency-topup`. Any external shop, card store, or checkout service can credit ChatLuna currency by POSTing a signed JSON notification.

> **Compliance note**: Operators are solely responsible for payment licensing, taxation, and local virtual-currency regulations when accepting real-money payments.

## Protocol

`POST {path}/{name}` (default: `/currency/topup/webhook`)

Headers:
- `Content-Type: application/json`
- `X-ChatLuna-Timestamp`: Unix timestamp in seconds
- `X-ChatLuna-Signature`: `sha256=` + hex HMAC-SHA256 of `${timestamp}.${rawBody}` using `secret`

## Node.js Example

```js
import { createHmac } from 'node:crypto'

const secret = process.env.TOPUP_SECRET
const body = JSON.stringify({
  id: 'shop-txn-8812',
  account: 'user:42',
  sku: 'pack-600',
  fiat: 'CNY',
  paid: 600
})
const ts = Math.floor(Date.now() / 1000).toString()
const sig = 'sha256=' + createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')

const res = await fetch('http://localhost:8080/currency/topup/webhook', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-chatluna-timestamp': ts,
    'x-chatluna-signature': sig
  },
  body
})
console.log(res.status, await res.json())
```

## curl Example

```bash
TS=$(date +%s)
BODY='{"id":"shop-txn-8812","account":"user:42","sku":"pack-600","fiat":"CNY","paid":600}'
SIG="sha256=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$TOPUP_SECRET" | awk '{print $2}')"

curl -X POST http://localhost:8080/currency/topup/webhook \
  -H 'Content-Type: application/json' \
  -H "X-ChatLuna-Timestamp: $TS" \
  -H "X-ChatLuna-Signature: $SIG" \
  -d "$BODY"
```
