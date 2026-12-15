# Agent Note: 货币充值服务

Status: implemented

## Problem

运营者希望用户能通过外部支付渠道用真实货币购买虚拟货币，其他插件（VIP、成就、促销）也希望在有人充值时做出响应。支付通知
可能被重复投递，可能在进程重启后才到达，也可能指向机器人已不认识的订单或用户。这些情况都不能重复入账，也不能悄悄丢掉
已付的钱。各渠道的差异只在于通知的签名方式和格式，因此订单逻辑必须共享，而不是每个渠道各写一遍。见
[货币系统](./2026-12-14-currency-system.zh.md)。

## Proposal

### 包

`packages/service/currency-topup` → `chatluna-plugin-currency-topup`，插件名 `chatluna-currency-topup`，服务
`chatluna_currency_topup`。`inject: ['chatluna_currency', 'model', 'database', 'server']`；用户指令以
`ctx.inject(['koishi'], …)` 挂载。渠道包向它注册；它本身不带任何渠道。

### 商品

```ts
interface Product {
  title: string
  fiat: string // ISO 4217，如 'CNY'
  price: number // 最小单位（分）
  grant: { currency: string; amount: number; scope?: string } // 具体货币
}
// Config.products: Dict<Product>，键为 sku
```

回执通过 sku 或指定了 sku 的待支付订单匹配商品。渠道也可以直接携带 grant（见 webhook 渠道），但仅在其自身配置信任时生效。
核心永远不按汇率换算法币金额。

### 订单

```ts
// chatluna_currency_topup_order，主键 id，[provider, externalId] 唯一；不受账本保留期清理影响
interface Order {
  id: string // UUIDv7，同时作为提供给渠道的商户订单号
  provider: string
  externalId?: string // 渠道交易号，支付后写入
  account?: string
  sku?: string
  fiat: string
  price?: number // 待支付订单的预期金额
  paid?: number // 渠道回报的实付金额，最小单位
  grantCurrency?: string
  grantScope: string
  grantAmount?: number // 经过 currency/before-topup 后的最终金额
  status: 'pending' | 'paid' | 'credited' | 'expired' | 'rejected'
  entry?: string // 账本流水 id
  note?: string // 拒绝原因或管理员备注
  payload?: string // 已验签的原始通知，用于审计
  createdAt: Date
  paidAt?: Date
  creditedAt?: Date
}
```

### 流程

1. **可选的下单**：`chatluna.currency.topup [sku]`（不带 sku 时列出商品）调用 `create(account, sku, provider)`，写入 `pending`
   订单，并把 `provider.checkout(order)` 的结果（URL 和/或文本）回复给用户。待支付订单在 `orderTtl` 后过期；过期订单收到付款仍会入账。
2. **接收**：`POST {path}/:provider` 读取原始请求体（上限 64 KiB），调用 `provider.receive(request)` 验签，返回 `Receipt`，或抛出
   `TopupError(status)`。该路由公开，不经过 WebUI 鉴权。
3. **去重**：已存在相同 `(provider, externalId)` 且状态为 `paid`、`credited` 或 `rejected` 的订单时，作为重复通知应答，不做其他处理。
4. **解析**：回执的 `order` id 选中待支付订单（account、fiat 与 `paid ≥ price` 必须一致）。没有订单 id 时，使用回执中的 `account`
   与 `sku`（或受信任的 `grant`）。任一项无法解析（未知账户、sku、订单或不一致）时，订单以 `rejected` 状态连同 `note` 和 payload 存下，
   触发 `currency/topup-rejected`，并仍向渠道返回成功应答。钱已经付了，应由管理员在 WebUI 处理，而不是让渠道无限重试。
5. **钩子**：serial 事件 `currency/before-topup(draft)` 可以修改 `draft.grant.amount`（例如首充奖励），但不能拒绝，因为钱已经付了。
6. **提交**：订单写为 `paid`，带上 `externalId` 和最终 grant。随后执行
   `chatluna_currency.gain(account, amount, { currency, scope, source: 'topup:<provider>', key: 'topup:<订单 id>' })`，订单变为
   `credited` 并记录 `entry`，然后触发 `currency/topup(order, entry)`。
7. **恢复**：启动时以及定时器触发时，对每个 `paid` 订单重新执行第 6 步。如果已经入账过，账本 key 会让 `gain` 不做任何事；此时
   订单关联到 `entry({ key })` 并标记为 `credited`，不会再次触发事件。

### API

```ts
provider(provider: TopupProvider): () => void // 绑定到调用方 ctx
create(account, sku, provider): Promise<{ order: Order; checkout?: Checkout }>
orders(filter, page): Promise<{ rows: Order[]; total: number }>
resolve(orderId, patch: { account?: string; sku?: string; grantAmount?: number; note?: string }): Promise<Order> // 管理员：rejected → credited
retry(orderId): Promise<Order> // 管理员：对 paid 订单重新执行第 6 步

interface TopupProvider {
  name: string // 路由段，也是 order.provider
  receive(request: TopupRequest): Promise<Receipt>
  checkout?(order: Order): Promise<Checkout>
  acknowledge?(result: 'credited' | 'duplicate' | 'rejected'): { status: number; body: string | object } // 渠道特定的应答，默认 200 { ok: true }
}
interface TopupRequest { headers: Dict<string>; query: Dict<string>; body: Buffer }
interface Receipt {
  externalId: string
  order?: string
  account?: string
  sku?: string
  grant?: { currency: string; amount: number; scope?: string }
  fiat: string
  paid: number
  payload: unknown
}
interface Checkout { url?: string; text?: string }
```

### 事件

```ts
'currency/before-topup'(draft: { order: Order; receipt: Receipt; grant: { currency: string; scope: string; amount: number } }): Awaitable<void>
'currency/topup'(order: Order, entry: Entry): void
'currency/topup-rejected'(order: Order): void
```

三者都在进程内、提交后发出。记录付款事实的是订单表，而不是事件。

### 配置

```ts
interface Config {
  path: string // '/currency/topup'
  provider: string // chatluna.currency.topup 使用的默认渠道
  products: Dict<Product>
  orderTtl: number // Time.hour * 2
  reconcileInterval: number // Time.minute * 5
}
```

## Alternatives considered

- **每个渠道自己写订单并入账**：否决。每个渠道都要重新实现去重和恢复。
- **只依赖账本 key**：否决。账本保留期会删除旧 key，90 天后渠道迟到的重试会再次入账。永久的 `(provider, externalId)` 约束可以挡住它。
- **对无法解析的回执返回错误让渠道重试**：否决。没有管理员介入订单永远无法解析，期间已付的钱也不可见。
- **允许 `before-topup` 拒绝付款**：否决。付款后拒绝会让钱悬空；应使用 `rejected` 并在机器人之外手动退款。
- **法币到积分的汇率**：v1 否决。商品给出精确的整数发放量，避免取整问题。

## Acceptance criteria

- 同一通知重复或并发投递，只入账一次，且两次都得到应答。
- 在 `paid` 与 `credited` 之间杀掉进程，重启后恰好入账一次，且不会再次触发 `currency/topup`。
- 未知账户、sku 或订单的回执以 `rejected` 存下并应答，之后可通过 `resolve()` 入账。
- 已过期的待支付订单收到付款仍会入账。
- `currency/before-topup` 可以提高发放量；订单中记录最终金额。
- 订单不受账本保留期清理影响。
- 插件注册的渠道在该插件卸载时被移除，其路由随后返回 404。

## Risks

- **合规**：在很多地区，用真实货币出售虚拟货币受到监管；README 写明由运营者负责。
- **退款与拒付**：v1 不处理。渠道侧退款需要在 WebUI 中手动 `reverse`。
- **公开路由**：必须能被渠道访问（反向代理、HTTPS）；错误配置的代理若丢弃请求头会导致验签失败。
- **原始请求体**：`@cordisjs/plugin-server` 需要提供未解析的请求体用于验签；若不提供，路由需自行注册原始请求体解析。
