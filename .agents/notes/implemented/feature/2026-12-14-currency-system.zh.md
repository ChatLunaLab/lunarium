# Agent Note: 货币系统

Status: implemented

## Problem

管理员希望不改动插件就能给任意官方或社区指令定价，而 ChatLuna v2 目前没有货币服务。Koishi 生态的现有方案都不够用：
`koishi-plugin-monetary` 在 `command/before-execute` 中先读后写地扣费，存在竞态且从不退款；`koishi-plugin-currency`
在 `command-error` 时退款，但 Koishi 不等待这个事件，捕获不到 checker 中止，启动时也没有对账。

初稿（`chatluna_v2_cordis/standalone/.claude/货币服务.md`）解决了扣费生命周期。ChatLunaLab/v2-mirror#320 的 RFC 及其 gist
进一步提出了货币组、分群作用域、系统账户、按实际金额结算的预授权、原子转账/交割与钩子。此外，系统现在还需要 WebUI，
以及其他插件可以响应的真实充值。本文确定包的拆分和所有跨包决策；每个包另有独立的 Agent Note。

## Proposal

### 原则

核心只做二阶段账本（hold → settle / refund）加一个原子的多分录写入。签到奖励、定期清零、优惠券、汇率、商店、背包和
排行榜都是基于其原语和事件构建的独立插件。

### 包

| 路径 | npm | 插件名 | 服务 | 职责 |
| --- | --- | --- | --- | --- |
| `packages/service/currency` | `chatluna-plugin-currency` | `chatluna-currency` | `chatluna_currency` | 账本、指令定价、用户指令 |
| `packages/service/currency-topup` | `chatluna-plugin-currency-topup` | `chatluna-currency-topup` | `chatluna_currency_topup` | 支付渠道注册、订单、webhook 路由、充值事件 |
| `packages/plugin/currency-topup-webhook` | `chatluna-plugin-currency-topup-webhook` | `chatluna-currency-topup-webhook` | — | 通用 HMAC 签名 webhook 渠道 |
| `packages/plugin/currency-webui` | `chatluna-plugin-currency-webui` | `chatluna-currency-webui` | — | WebUI 页面 |
| `packages/plugin/currency-checkin` | `chatluna-plugin-currency-checkin` | `chatluna-currency-checkin` | — | 每日签到奖励 |
| `packages/pack/currency` | `chatluna-plugin-currency-pack` | — | — | 一次装上以上五个包的插件包 |

依赖单向：`currency-topup-webhook → currency-topup → currency`；`currency-webui → currency`，`currency-topup` 部分为可选；`currency-checkin → currency`。
每条依赖都写在 `peerDependencies`，所有使用者共享每个包唯一的根副本；插件包把它们一起装上（[货币插件包](./2026-12-15-currency-pack.zh.md)）。之后新增的支付渠道作为插件包的另一个可选成员加入。
没有任何包依赖 `plugin/` 下的包。之后的渠道（爱发电、易支付、Stripe）各自是新的 `packages/plugin/currency-topup-<provider>`。
所有包均为 MIT，与 Lunarium 其他包一样面向 ChatLuna v2 预发布版本。

### 所有包共享的决策

1. **账户是带命名空间的字符串。** 真实用户为 `user:<koishi uid>`（Koishi 绑定已把多个平台账号合并为同一 uid）；系统账户为
   `sys:<name>`，如 `sys:tax`、`sys:jackpot`；插件也可以占用其他 `<namespace>:<id>`（例如 `shop:<id>`）。格式：
   `^[a-z][a-z0-9_-]*:\S+$`。排行榜按 `user:` 过滤。
2. **金额为安全整数。** 对外 API 入参始终为正数。流水行带符号：正数为入账，负数为出账。核心没有浮点数，也没有汇率。
3. **货币是任意字符串**（`default`、`daily_free`、`stock:AAPL`），首次写入即创建。货币组是配置中的有序列表，按顺序抵扣。
4. **作用域是独立的列，不是名字前缀。** `''` 为全局，`guild:<platform>:<guildId>` 为单群，`alliance:<name>` 为多群联盟。
   核心以显式选项 `scope` 接收作用域；只有指令定价会从 session 推导它。
5. **幂等键。** 入账类写入（`gain`、`transfer`、`exchange`、`set`）接受 `key`，在流水表中唯一。充值同时依赖它和自己的永久订单表。
6. **事件只在进程内。** 提交后发出；监听器失败只记日志，绝不回滚写入。命名遵循 v2 约定：`currency/before-charge`、
   `currency/change`、`currency/before-topup`、`currency/topup`、`currency/topup-rejected`。提交与发出之间崩溃会丢失该事件；
   需要精确状态的消费者应重新读取流水或订单。
7. **指令定价依赖 `command/after-execute`**，由 v2 patchbay 对 `@koishijs/core` 的补丁提供。缺少该事件时，定价不会安装。
8. **不在范围内：** `monetary` 兼容、多个 ChatLuna 实例共享一个数据库、核心汇率、背包。

### RFC（#320）各项的处理

| RFC 条目 | 决策 |
| --- | --- |
| 原生多币种，无注册表 | 保留 |
| 货币组与 `breakdown` | 保留；组名只能用于扣费和查询余额 |
| 以名字前缀实现作用域 | 改为 `scope` 列 |
| 有符号整数 uid，`≤ 0` 为系统账户 | 改为带命名空间的字符串 |
| 流水符号遵循直觉 | 保留：正数入账，负数出账 |
| `settle(actualAmount)` | 保留；实际金额超过冻结金额时抛出 `RangeError` |
| 带税率的 `transfer`、`exchange` | 保留；两者都是同一个多分录提交的薄封装 |
| `before-charge` / `after-change` 钩子 | 保留为 `currency/before-charge` 与 `currency/change` |

## Alternatives considered

- **新建 `packages/currency/` 分类**：否决。Lunarium 保持 `service/`、`plugin/`、`adapter/` 的划分。
- **定价作为独立插件**：否决。给指令定价是主要用途，独立成包只会增加接线。
- **所有功能放在一个包**：否决。充值会带来公开 HTTP 路由、订单表和渠道密钥，大多数机器人用不到。
- **有符号整数 uid，负数为系统账户**：否决。存在魔法数字，也不适合 Koishi session 之外的调用方。
- **作用域作为货币名前缀**：否决。一旦名字含 `:` 且涉及货币组，解析就有歧义。
- **持久化事件 outbox**：v1 否决。涉及资金的持久性改由订单表和幂等键保证。

## Acceptance criteria

- 上述四个包目录已创建，且每个包都有独立的 Agent Note。
- 各包 Agent Note 的验收标准全部满足。
- 端到端：签名 webhook 即使重复投递、或进程在步骤之间重启，也恰好入账一次；有价格的指令只扣费一次，并在中止、报错或
  崩溃时退款；WebUI 能展示以上全部内容。

## Risks

- **v2 依赖未发布**：`@chatluna/ui-kit`、`ui-schema-form`、`ui-server`、`server`、`permission`、`schema` 尚未发布到 npm，
  Lunarium 需要等 v2 发布或通过 workspace 链接才能构建这些包。
- **WebUI 构建**：Lunarium 的 `yakumo.yml` 还没有 `@chatluna/ui-client/yakumo` / Vite 客户端构建流程。
- **core 补丁**：`command/after-execute` 扩大了 `@koishijs/core` 补丁面，每次 Koishi 升级都需要一并迁移。
- **真实资金**：支付牌照与虚拟货币相关规定由运营者自行负责，充值包的 README 必须写明。
- **事件可能丢失**：进程内事件不是事实来源。
