# Agent Note: 货币账本服务

Status: implemented

## Problem

货币系统需要唯一的余额所有者。并发扣费不能透支；每一笔扣款都必须以结算或退款结束，进程崩溃也不例外。插件和管理员需要
原子的转账与交割。有价格的指令必须在指令作者不做任何配合的情况下完成计费。包拆分与共享决策见
[货币系统](./2026-12-14-currency-system.zh.md)。

## Proposal

### 包

`packages/service/currency` → `chatluna-plugin-currency`，插件名 `chatluna-currency`，服务 `chatluna_currency`。
`inject: ['model', 'database', 'timer']`。指令相关子插件以 `ctx.inject(['koishi'], …)` 挂载，与 puppeteer 的 `restart` 相同。

```
src/
  index.ts         Config、inject、apply
  config.ts
  service.ts       CurrencyService：对外的一行式方法
  ledger.ts        事务核心：分录、冻结、结算/退款、幂等键
  recovery.ts      启动退款、过期扫描、保留期清理
  database.ts      model.extend
  types.ts         Entry、Charge、选项、模块扩充
  plugins/
    pricing.ts     价格解析、before-execute / after-execute、help 中的价格
    commands.ts    chatluna.currency* 指令
  locales/{zh,en}.yml
tests/
```

### 表

```ts
// chatluna_currency_balance，主键 [account, scope, currency]
interface Balance {
  account: string // 'user:42'、'sys:tax'
  scope: string // '' = 全局
  currency: string // 始终是具体货币
  value: number // 非负整数
  updatedAt: Date
}

// chatluna_currency_entry，主键 id，key 唯一
interface Entry {
  id: string // UUIDv7
  key?: string // 调用方幂等键
  ref?: string // 同一次转账/交割的各分录共享；冲正行指向被冲正的流水 id
  account: string
  scope: string
  currency: string // 请求时的名字：具体货币或货币组
  amount: number // 带符号：> 0 入账，< 0 出账
  breakdown?: Dict<number> // 具体货币 → 金额绝对值，仅货币组扣费时存在
  status: 'held' | 'settled' | 'refunded'
  source: string // 'command:draw'、'transfer'、'topup:webhook'、'admin:set'
  reason?: string
  boot: string // 开单的服务实例 id
  detached: boolean
  expiresAt?: Date
  createdAt: Date
  closedAt?: Date
}
```

除 hold 外，每次写入的每条分录都是一行 `settled`。hold 开一行金额为负的 `held`。以低于冻结额的 `actual` 结算时，把 `amount`
改写为 `-actual` 并退回差额；退款把状态设为 `refunded` 并全额退回。关闭超过 `retention` 的行会被删除；被删除行的 key 不再
去重，需要永久幂等的调用方自行保存记录（充值订单就是这样做的）。

### API

```ts
interface Target { currency?: string; scope?: string } // 默认 config.defaultCurrency、''
interface WriteOptions extends Target { source?: string; reason?: string }
interface Leg { account: string; currency: string; scope?: string; delta: number }

balance(account, target?): Promise<number> // 货币组 → 成员之和
balances(account, scope?): Promise<Balance[]>
gain(account, amount, options?: WriteOptions & { key?: string }): Promise<boolean> // false = key 已使用
cost(account, amount, options?: WriteOptions): Promise<boolean> // false = 余额不足或被拒绝
hold(account, amount, options?: WriteOptions & { ttl?: number; session?: Session }): Promise<Charge | undefined>
charge(id): Promise<Charge | undefined> // 重新取得本实例的未关闭扣款
transfer(from, to, amount, options?: WriteOptions & { key?: string; tax?: number }): Promise<boolean>
exchange(legs: Leg[], options?: { source?: string; reason?: string; key?: string }): Promise<boolean>
set(account, value, options: WriteOptions & { key?: string }): Promise<void>
reverse(entryId, reason): Promise<boolean> // 为 settled 流水写入冲正行
entry(query: { id: string } | { key: string }): Promise<Entry | undefined>
entries(filter, page): Promise<{ rows: Entry[]; total: number }>

interface Charge {
  readonly id: string
  readonly account: string
  readonly amount: number // 冻结金额
  readonly closed: boolean
  settle(actual?: number): Promise<boolean> // true = 本次调用关闭了它
  refund(reason?: string): Promise<boolean>
  detach(ttl?: number): void
}
```

规则在服务边界检查一次：

- 金额必须是正的安全整数，否则抛出 `RangeError`。`settle(actual)` 要求 `0 ≤ actual ≤ amount`；可能需要更多的调用方应预先多冻结。
- 只有 `balance`、`hold`、`cost` 接受货币组名。`gain`、`set`、`transfer`、`exchange` 只接受具体货币，传入组名抛出 `TypeError`。
  具体货币不能与货币组同名。
- 带 `tax`（取值 `[0, 1)`）的 `transfer` 把 `floor(amount × tax)` 转入 `config.taxAccount`，其余转给收款方；所有分录共享一个 `ref`。
- `cost` 即 `hold` 后紧接 `settle`。`gain`、`transfer`、`set` 都是与 `exchange` 相同的多分录提交的封装。

### 事务

每次写入都在一个 `ctx.database.transact` 中完成：

- **扣减**：`tx.set(balance, { account, scope, currency, value: { $gte: n } }, (row) => ({ value: $.sub(row.value, n) }))`。
  未匹配到行即余额不足，事务抛出并回滚，调用方得到 `false`/`undefined`。并发 hold 不会透支。
- **入账**：以 `$.add` upsert。
- **货币组 hold**：在事务内读取各成员余额，按顺序规划拆分，再逐个执行带守卫的扣减。若并发写入先抽空了某个成员，守卫失败，
  整个 hold 失败，并自动重试一次。
- **结算 / 退款**：按状态守卫更新 `tx.set(entry, { id, status: 'held' }, …)`。只有这次更新命中时才动钱，所以两者幂等且互斥。
  部分退回按 `breakdown` 逆序：最后的成员（通常是付费货币）先退。

需要支持事务的驱动：SQLite、MySQL 或 PostgreSQL（MongoDB 仅限副本集）。

### 崩溃恢复

- 每个服务实例生成一个 `boot` id。`Service.init` 时退还所有 `boot` 不同的 `held` 行（`currency/change` 的 kind 为 `recover`）。
  插件重载也算新实例；旧实例的调用方手里的 `Charge` 之后会被状态守卫挡住，不做任何事。
- 未 detach 的 hold 设置 `expiresAt = now + holdTimeout`（默认 10 分钟），以防 after-execute 缺失。detach 的 hold 使用
  `ttl ?? detachTtl`（默认 1 小时）。`sweepInterval` 定时器退还过期的 hold（kind 为 `expire`）。
- 每日定时器删除关闭超过 `retention`（默认 90 天）的行。

### 事件

```ts
// serial：监听器可修改 draft.amount（优惠券、VIP），或返回 true 拒绝
'currency/before-charge'(draft: ChargeDraft): Awaitable<void | boolean>
interface ChargeDraft { account: string; scope: string; currency: string; amount: number; source: string; session?: Session }

// 通知，提交后发出
'currency/change'(change: { kind: ChangeKind; entries: Entry[] }): void
type ChangeKind = 'gain' | 'hold' | 'settle' | 'refund' | 'expire' | 'recover' | 'transfer' | 'exchange' | 'set' | 'reverse'
```

`before-charge` 在 `hold` 内运行（因此 `cost` 也会触发）。金额被改为 `0` 时扣费免除：`hold` 返回一个已关闭的 `Charge`，且不写行。
被拒绝时 `hold` 返回 `undefined`，`cost` 返回 `false`。

### 指令定价（`plugins/pricing.ts`）

```ts
interface Price { amount: Computed<number>; currency?: string }
```

- 价格先读配置 `prices[指令名]`（由 WebUI 写入），再读 `Command.Config.price`（通过 `ctx.schema.extend('command', …)` 与模块扩充
  添加）。字段名用 `price` 而不是 `cost`，避免同时安装 `monetary`/`currency` 插件时重复扣费。指令选项新增 `free: boolean`，
  使用免费选项时不扣费。
- **生命周期**：在权限检查之后追加 `ctx.before('command/execute')` 监听器。它用 `session.resolve` 解析价格，以
  `source: 'command:<name>'` 执行 hold，并把结果挂到 `argv.charge`。余额不足时以 `currency.insufficient`（显示价格和余额）中止。
  打过补丁的 core 在 `finally` 中等待 `command/after-execute(argv, outcome)`：`aborted` 或 `error` 时退款；`ok` 时结算，除非扣款已
  detach 或已关闭。监听器自身的错误只记日志。
- **软失败**是显式的：action 调用 `argv.charge?.refund(reason)`。返回任何值都算成功。action 返回后仍在进行的长任务调用
  `argv.charge.detach(ttl?)`，之后再 `settle()`/`refund()`。
- **补丁检测**：如果运行时不提供 `command/after-execute`（v2 补丁暴露 `Symbol.for('chatluna.koishi.after-execute')` 标记），定价
  不会安装，并记录错误。绝不在无法结算的情况下扣费。
- **账户与作用域**：账户为 `user:${session.user.id}`；没有 `session.user` 的 session 免费。作用域由 `config.scope` 决定：群在某个
  联盟中 → `alliance:<name>`；否则 `guild` 模式 → `guild:<platform>:<guildId>`；否则 `''`。私聊始终为 `''`。
- `help <指令>` 显示生效价格。通过嵌套 `session.execute` 运行的指令各自单独计费。

### 指令（`plugins/commands.ts`）

- `chatluna.currency [currency]`：查看自己在当前作用域的余额；`-a` 列出所有货币。
- `chatluna.currency.pay <user> <amount> [currency]`：仅在 `transfer.enabled` 时可用，按 `transfer.tax` 收税。
- `chatluna.currency.grant <user> <amount> [currency]` 与 `chatluna.currency.set <user> <value> [currency]`：管理指令，照常由
  `command:chatluna.currency.grant` 等权限控制（默认等级 4）。

### 配置

```ts
interface Config {
  defaultCurrency: string // 'default'
  names: Dict<string> // 显示名，如 { default: '积分' }
  groups: Dict<string[]> // { default: ['daily_free', 'paid'] }
  scope: { mode: 'global' | 'guild'; alliances: Dict<string[]> } // 联盟 → ['onebot:123', …]
  prices: Dict<Price> // 隐藏；由 WebUI 管理
  taxAccount: string // 'sys:tax'
  transfer: { enabled: boolean; tax: number } // false、0
  holdTimeout: number // Time.minute * 10
  detachTtl: number // Time.hour
  sweepInterval: number // Time.minute
  retention: number // Time.day * 90
}
```

编辑 `prices` 不能重启服务，因为重启会以新实例身份退还所有未关闭的 hold。定价通过实时配置更新读取 `prices`；如果 Cordis 4
无法在不重载的情况下接受部分配置更新，`prices` 改存到 `chatluna_currency_price` 表，实现时再定。

## Alternatives considered

- **先读后写的 `cost`（monetary）**：否决。两个并发调用都可能通过余额检查。
- **只在 `command-error` 时退款**：否决。该事件不被等待，捕获不到 checker 中止，也没有启动对账。
- **只提供退款 API，原子性交给插件**：否决；`hold` 仍作为底层原语保留。
- **action 没有返回值时退款**：否决。这是启发式判断，会误退故意不回复的指令。
- **在 `command-added` 时包装 `_actions`，而不是给 core 打补丁**：否决。捕获不到 checker 中止，依赖的内部实现也不比补丁更稳定。
- **`settle(actual)` 超出冻结额时截断**：否决。静默截断会掩盖计费错误。
- **`transfer` 与 `exchange` 分别实现**：否决。一个多分录提交即可覆盖两者。
- **作用域作为货币名的一部分**：否决，见系统总览。

## Acceptance criteria

- 对同一余额并行 hold，余额永远不会低于零。
- 有价格的指令只扣费一次：之后的 checker 中止或 action 抛错时退款，action 返回值时结算。
- action 内调用 `argv.charge.refund()` 会退款；第二次 `settle`/`refund` 不做任何事并返回 `false`。
- 货币组扣费按顺序拆分并记录 `breakdown`；`settle(actual)` 从最后的成员开始退回差额；退款精确恢复每个成员。
- detach 的扣款在 action 返回后仍为 `held`，在 `settle()`/`refund()` 或 `ttl` 到期时关闭。
- 模拟重启（新的 boot id）后，所有旧的 `held` 行都恰好退款一次。
- 带税 `transfer` 与多分录 `exchange` 要么全部生效，要么全部不生效；重复使用的 `key` 不产生任何变化。
- `free` 选项不扣费；余额不足时以 `currency.insufficient` 中止且不产生任何变化。
- `currency/before-charge` 可以降低、免除或拒绝扣费；每次提交的写入恰好触发一次 `currency/change`。
- 测试中（无保留期清理）每个 (account, scope, 具体货币) 的余额等于其 `held` 与 `settled` 行的带符号金额之和。
- `help <指令>` 显示生效价格。

## Risks

- **工作已完成但结算前崩溃**：用户会拿到退款。这是有意偏向用户；带有不可逆副作用的指令应提前调用 `argv.charge.settle()`。
- **货币组 hold 的竞争**可能报告余额不足，而重试本可以成功；已内置一次重试。
- **多个实例共享一个数据库**时会互相退还对方的 hold。共享数据库需要把 `boot` 改为 `(instance, boot)`。
- **补丁维护**：每次 Koishi 升级都需要迁移 `command/after-execute`。
- **没有 Koishi 用户**：WebUI 或 schedule 触发的执行没有 `session.user`，永远不会被扣费。
