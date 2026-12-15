# Agent Note: 通用签名充值 webhook

Status: implemented

## Problem

第一个充值渠道不应把系统绑定到某一家支付公司。很多运营者已经在用现成的商店、卡密站或自建收银台售卖，这些系统都能在
付款成功后调用一个 URL。它们需要一个有文档的签名回调，几行代码就能接入。它同时也是 `TopupProvider` 的参考实现。见
[货币充值服务](./2026-12-14-currency-topup-service.zh.md)。

## Proposal

### 包

`packages/plugin/currency-topup-webhook` → `chatluna-plugin-currency-topup-webhook`，插件名 `chatluna-currency-topup-webhook`，
`inject: ['chatluna_currency_topup']`。`apply` 只注册一个渠道，不持有状态。

### 配置

```ts
interface Config {
  name: string // 渠道名与路由段，默认 'webhook'；多个实例需要不同的名字
  secret: string // Schema.string().role('secret').required()
  tolerance: number // 允许的时钟偏差，Time.minute * 5
  trustGrant: boolean // 是否接受 body.grant 代替 sku，默认 false
  checkoutUrl?: string // chatluna.currency.topup 使用的模板，如 'https://shop.example/pay?order={order}&sku={sku}'
}
```

### 协议

`POST {path}/{name}`，`Content-Type: application/json`，并带上：

- `X-ChatLuna-Timestamp`：Unix 秒。
- `X-ChatLuna-Signature`：`sha256=` + 以 `secret` 为密钥、对 `` `${timestamp}.${rawBody}` `` 计算的 HMAC-SHA256 十六进制值。

```json
{
  "id": "shop-txn-8812",
  "order": "0193b2c4-…",
  "account": "user:42",
  "sku": "pack-600",
  "grant": { "currency": "paid", "amount": 600 },
  "fiat": "CNY",
  "paid": 600
}
```

`id`、`fiat`、`paid`（最小单位）必填。`order`（来自下单）与 `account` 至少一个。`sku` 与 `grant`（需开启 `trustGrant`）至少一个。
带 `order` 但既无 `sku` 也无 `grant` 时，使用订单的 sku。

`receive` 依次检查：
1. 时间戳在 `tolerance` 之内。
2. 签名一致，用 `crypto.timingSafeEqual` 比较。
3. JSON 结构通过 Schema 校验。

然后把请求体映射为 `Receipt`（`externalId = id`）。失败时抛出 `TopupError`：401（时间或签名）或 400（结构）。

响应：
- 每个验签通过的通知都返回 `200 {"ok":true,"order":"…","status":"credited"|"duplicate"|"rejected"}`，发送方即可停止重试。
- 否则返回 `401` / `400`。

发送方应在网络错误和 5xx 时重试。

`checkout(order)` 用 `{order}`、`{sku}`、`{account}`、`{price}`、`{fiat}` 填充 `checkoutUrl`。未配置 `checkoutUrl` 时，该渠道只接受直接通知。

README 附带 curl 示例和一个十行左右的 Node 发送示例。

## Alternatives considered

- **先做爱发电 / 易支付 / Stripe**：推迟。各自有独立的签名方案和订单 API，之后作为独立的 `currency-topup-<provider>` 包实现同一接口。
- **在请求头或查询参数中放共享密钥，不做 HMAC**：否决。密钥会通过日志和代理泄露，也无法绑定请求体。
- **签名不含时间戳**：否决。截获的请求可以被无限重放。`(provider, externalId)` 约束能阻止重复入账，但挡不住换了新 id 的重放。
- **默认信任 `grant`**：否决。一旦密钥泄露，攻击者可以凭空发放任意金额，而不只是购买已配置的商品。

## Acceptance criteria

- 签名正确的请求会入账；签名后被修改的请求体、错误的密钥或过期的时间戳返回 401 且不写入任何数据。
- 相同 `id` 的重放返回 `duplicate`，不会入账。
- `trustGrant` 关闭时，只携带 `grant` 的请求体以 400 拒绝。
- 两个 `name` 和密钥不同的实例可以同时工作。
- README 中的示例发送程序能对本地实例成功调用。

## Risks

- **密钥保管**：密钥保存在 ChatLuna 配置中，运营者必须保护好配置文件及其备份。
- **时钟偏差**：发送方机器偏差超过 `tolerance` 会导致 401；错误响应会说明是哪项检查失败。
