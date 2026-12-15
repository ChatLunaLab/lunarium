# Agent Note: 货币插件包

Status: implemented

## Problem

货币系统由五个包组成（[货币系统](./2026-12-14-currency-system.zh.md)）：

| 路径 | npm | 依赖服务 | 实现服务 |
| --- | --- | --- | --- |
| `packages/service/currency` | `chatluna-plugin-currency` | `model`、`database`、`timer`；可选 `koishi` | `chatluna_currency` |
| `packages/service/currency-topup` | `chatluna-plugin-currency-topup` | `chatluna_currency`、`model`、`database`、`server`；可选 `koishi`、`timer` | `chatluna_currency_topup` |
| `packages/plugin/currency-topup-webhook` | `chatluna-plugin-currency-topup-webhook` | `chatluna_currency_topup` | — |
| `packages/plugin/currency-webui` | `chatluna-plugin-currency-webui` | `chatluna_currency`、`chatluna_webui`、`chatluna_config`、`koishi`、`permissions`；可选 `chatluna_currency_topup` | — |
| `packages/plugin/currency-checkin` | `chatluna-plugin-currency-checkin` | `chatluna_currency`、`model`、`database`、`koishi` | — |

拆成独立包的决定不变：充值会带来公开路由、订单表和支付密钥，大多数机器人用不到。但拆包也有代价：

- 用户要在市场里逐个找到这些包，并按正确顺序安装。
- 每个包都把兄弟包写在 `dependencies`（`workspace:^`）里，npm 安装时会在每个使用者下面嵌套一份私有的 `chatluna-plugin-currency`。`currency-topup` 在运行时导入 `assertAccount`、`uuidv7` 等账本工具，`currency-topup-webhook` 在运行时导入 `currency-topup` 的 `TopupError` 类。`currency-topup` 有两份时，跨副本的 `instanceof TopupError` 会失败；账本工具有两份时，版本也可能分叉。
- 市场只显示根依赖，嵌套副本看不到，也无法更新。
- v2 的布局规则（standalone 的 `.agents/notes/proposed/architecture/2026-12-13-plugin-packages-and-profiles.zh.md`）只允许插件通过 `peerDependencies` 依赖另一个插件服务。

ChatLuna v2 的插件包（`chatluna.bundle`）会把多个包装成根依赖，并挂到同一个插件分组里。standalone 的插件包 v2 笔记（`.agents/notes/proposed/feature/2026-12-15-plugin-packs-v2.zh.md`）为成员增加了 `required`、`optional`、`version`、`description`，安装对话框也可以逐个勾选成员。

## Proposal

### 插件包

新增 `packages/pack/currency`，以 `chatluna-plugin-currency-pack` 发布。必须带 `chatluna-plugin-` 前缀，因为 `registry-source` 只收录 `@chatluna/*` 和 `chatluna-plugin-*`。现有的 `packages/*/*` 工作区通配已经覆盖新的 `pack/` 目录。

```json
{
  "name": "chatluna-plugin-currency-pack",
  "version": "0.1.0",
  "type": "module",
  "files": ["README.md"],
  "peerDependencies": { "chatluna": "^2.0.0-alpha.0", "cordis": "^4.0.0-rc.12" },
  "cordis": {
    "exports": { ".": null },
    "description": { "zh": "货币系统插件包：账本、签到、WebUI，以及可选的真实充值。", "en": "Currency system pack: ledger, check-in, WebUI and optional real-money top-ups." }
  },
  "chatluna": {
    "category": "service",
    "bundle": [
      { "name": "chatluna-plugin-currency", "version": "^0.1.0", "required": true },
      { "name": "chatluna-plugin-currency-checkin", "version": "^0.1.0" },
      { "name": "chatluna-plugin-currency-webui", "version": "^0.1.0" },
      { "name": "chatluna-plugin-currency-topup", "version": "^0.1.0", "optional": true },
      { "name": "chatluna-plugin-currency-topup-webhook", "version": "^0.1.0", "optional": true, "disabled": true }
    ]
  }
}
```

- 插件包没有代码、没有 `tsconfig.json`、没有 `lib/`，也不出现在根 `tsconfig.json` 的引用里。它的 `README.md` 列出成员、说明各成员需要哪些 ChatLuna 服务，并重复充值 README 里的真实货币提示。
- 成员状态：
  - 账本必装；
  - 签到和 WebUI 默认勾选；
  - 充值和 webhook 可选。
- 勾选 webhook 会选中并锁定充值：webhook 需要 `chatluna_currency_topup`，而充值正是实现它的成员。
- webhook 以禁用状态开始（`disabled: true`）：它的 `secret` 在配置里是 `.required()`，运营者填写之前无法启动。
- WebUI 只是可选地需要充值，所以永远不会把充值带进来。
- 每行的简介来自成员自己的 `cordis.description`，插件包不声明 `description` 覆盖。
- 所有成员范围都是 `^0.1.0`。改动任何成员范围时同时提升插件包版本，让成员升到新的次版本这件事只通过插件包更新发生。
- 插件包发布到 npm，经远端 ChatLuna 注册表进入市场。它不是内置离线插件包，也不声明 `onboarding`，所以 `/setup` 不会列出它。

### 兄弟依赖改为 peer

每个货币包把兄弟包从 `dependencies` 移到 `peerDependencies`（`^0.1.0`），`workspace:^` 请求移到 `devDependencies` 供单仓构建使用：

| 包 | peer 依赖 |
| --- | --- |
| `currency-topup` | `chatluna-plugin-currency` |
| `currency-topup-webhook` | `chatluna-plugin-currency-topup` |
| `currency-webui` | `chatluna-plugin-currency`；`chatluna-plugin-currency-topup` 配 `peerDependenciesMeta.optional`，因为只做类型导入 |
| `currency-checkin` | `chatluna-plugin-currency`（只做类型导入） |

插件包会把每个选中的成员装成根依赖，每个 peer 都由唯一的根副本满足。手动只装一个成员的用户会看到市场已有的 peer 警告（standalone 的 `2026-10-22-install-peer-warnings` 笔记）和服务树的缺失服务提示。

### 仓库

- 根 `README.md` 增加 `### Packs` 小节列出插件包，并在 `Services` 和 `Plugins` 下列出五个成员。
- 货币系统笔记补上签到包和插件包。
- 签到插件有自己的笔记（[货币签到](./2026-12-15-currency-checkin.zh.md)）。

## Alternatives considered

- **一个包加 `cordis.exports` 子路径。** 按决定否决：充值的路由和订单表会发给每个机器人，也推翻了货币系统笔记里的拆包。
- **保留兄弟 `dependencies`，只在上面加插件包。** 否决：npm 仍会在每个成员下嵌套私有副本，`TopupError` 的身份会断开，市场也看不到、更新不了嵌套副本。
- **把它做成 standalone `BUILTIN_BUNDLES` 里的内置离线插件包。** 否决：货币系统是 Lunarium 里的社区级功能，不属于引导流程；远端插件包可以按自己的节奏发布。
- **默认勾选充值。** 否决：充值会开放公开 HTTP 路由，还需要支付渠道，所以保持手动开启。
- **webhook 以启用状态挂载。** 否决：必填的 `secret` 会让首次启动校验失败。

## Acceptance criteria

- `packages/pack/currency/package.json` 与上面的清单一致，`README.md` 存在，`yarn yakumo build` 跳过插件包且不报错。
- 没有任何货币包在 `dependencies` 里列出兄弟包；每个包按上表声明 peer，Lunarium 中 `yarn install` 与 `yarn typecheck` 通过。
- 在使用插件包 v2 的市场中：
  - 按默认选项安装插件包，会把 `currency`、`currency-checkin`、`currency-webui` 作为根依赖装进同一个插件分组；
  - 勾选 webhook 会加上 `currency-topup` 和 `currency-topup-webhook`，webhook 条目为禁用；
  - 在已安装的插件包里取消勾选 WebUI，只移除 WebUI 的条目和包。
  - 在插件设置页中，插件包节点把它的所有成员作为一个整体启用或禁用，页面显示插件包控件而不是配置表单。
- 注册表索引列出 `chatluna-plugin-currency-pack`，带有 `bundle` 和 `service` 分类。

## Risks

- **没有插件包 v2 的市场**会忽略 `required` 和 `version`，并仍然把所有可选成员装上并禁用。插件包在那里也能用，只是不够精确。
- **peer 依赖需要根安装。** 不装账本就手动 `npm install chatluna-plugin-currency-topup`，会在服务注入时失败而不是在安装时失败；peer 警告和服务树会提示。
- **范围滞后。** 超出 `^0.1.0` 的成员版本要等插件包重新发布才会被采用。这是有意的，但成员发布次版本时必须同时发布插件包。
- **发布依赖。** 五个成员都发布后插件包才有用。在它们构建所需的 v2 UI 包能被 Lunarium 访问之前，成员都无法发布（见货币系统笔记的风险）。
