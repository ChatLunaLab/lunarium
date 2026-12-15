# Agent Note: 货币 WebUI

Status: implemented

## Problem

管理员需要给指令定价、查看余额、修正错误、关注充值。靠聊天指令和配置文件做这些事无法扩展；尤其是给社区插件定价，需要看到
所有已注册指令及其当前价格。运营者还需要看出经济是否在通胀：每个来源产出多少钱，每个消耗点回收多少钱。见
[货币系统](./2026-12-14-currency-system.zh.md)。

## Proposal

### 包

`packages/plugin/currency-webui` → `chatluna-plugin-currency-webui`，插件名 `chatluna-currency-webui`。与 v2 的 `*-webui` 包一样
是双面包：
- 服务端代码在 `src/`
- 浏览器代码在 `client/`
- wire 类型通过 `src/types.ts` 共享
- `client/locales/{zh,en}.yml` 通过 locale API 注册

客户端入口通过 `ctx.chatluna_webui.addEntry({ baseUrl: import.meta.url, source: '../client/index.ts', bundle: '../dist/client.js' })` 注册。

`inject: ['chatluna_currency', 'chatluna_webui', 'chatluna_config', 'koishi', 'permissions']`。充值部分以
`ctx.inject(['chatluna_currency_topup'], …)` 挂载，只有该服务存在时才显示对应标签页。

页面由 `@chatluna/ui-kit`、`SchemaForm` 和目录组件组成，不手写已有控件。写操作是以 `actionSubject` 和权限 `currency.manage` 保护的
WebUI action；读取需要 `currency.view`。每次管理写入都记录 `source: 'admin:webui'`，`reason` 中包含 WebUI 用户。

### 路由与标签页

`/currency/:tab?`：

- **概览**
  - 各货币、各作用域的流通量（仅 `user:` 账户）。
  - 未关闭的 hold（数量与金额）。
  - 水龙头与水池：近 1 / 7 / 30 天按 `source` 聚合的已结算金额。
  - 仪表盘小组件 `currency.overview` 显示核心数字。
- **账户**
  - 按 Koishi 用户（名字、平台 id）或原始账户（`sys:tax`）搜索。
  - 按作用域和货币显示余额。
  - 发放与设置余额，必须填写原因；下方列出该账户的近期流水。
- **价格**
  - 列出 `ctx.koishi.commander._commandList` 中的所有指令（与 v2 指令 HTTP 路由读取方式相同）。
  - 每条显示生效价格、来源（`config`、`plugin` 或无）以及是否有 `free` 选项。
  - 编辑结果通过 `chatluna_config.save` 写入 `chatluna-currency` 条目的 `prices`，不重启服务（见账本服务 Agent Note）。
- **流水**
  - 按状态、账户、货币、作用域、来源和时间筛选。
  - 退还 `held` 行，冲正 `settled` 行（写入补偿流水），查看共享同一 `ref` 的所有分录。
- **充值**（仅在充值服务存在时）
  - 按状态和渠道筛选订单，附带保存的 payload。
  - `rejected` 订单：指定账户或 sku 后入账（`resolve`）。卡住的 `paid` 订单：重试。
  - 通过充值配置上的 `SchemaForm` 编辑商品。

实时数字通过 `ctx.chatluna_webui.state('currency.*')` 更新，在 `currency/change` 与 `currency/topup` 时刷新，节流为每秒一次。

### 构建

Lunarium 目前没有 WebUI 客户端构建流程。本包需要在根 `yakumo.yml`/devDependencies 中加入 `@chatluna/ui-client/yakumo` 与 Vite，
并且 v2 的 `@chatluna/ui-*` 包可以被解析（已发布或已链接）。在写第一个客户端文件之前先完成这一步。

## Alternatives considered

- **只在插件配置页配置价格**：否决。它无法列出其他插件的指令，也无法显示生效价格的来源。
- **在页面路由中直接查询数据库**：否决。读取经过 `chatluna_currency.entries` 与 `chatluna_currency_topup.orders`，页面才不会偏离服务的不变量。
- **所有操作共用一个权限**：否决。客服人员可能需要查看流水，但不能凭空发钱。

## Acceptance criteria

- 价格页列出所有已加载插件的指令及其生效价格和来源。保存价格后下一次执行即生效，且不会退还未关闭的 hold。
- 可以按 Koishi 用户或原始账户找到账户；发放和设置余额必须填写原因，并出现在流水中。
- 流水页可以筛选、退还 `held` 行、冲正 `settled` 行；被冲正的流水链接到其补偿流水。
- 在预置测试数据库上，概览中的合计与流水一致。
- 没有充值服务时不显示充值页；存在时可以把 `rejected` 订单处理为入账。
- 没有 `currency.manage` 的用户看不到写操作控件，服务端也会拒绝其 action。
- zh 与 en 文案覆盖所有可见字符串。

## Risks

- **构建前置条件**（见“构建”）在 v2 UI 包可被 Lunarium 访问之前阻塞本包。
- **`_commandList` 是 Koishi 内部字段**：v2 已在使用，升级时可能变化。
- **流水量大**：表变大后，概览聚合必须使用带索引的范围查询（`createdAt`、`source`），或像 `chatluna_usage_daily` 那样做每日汇总。
