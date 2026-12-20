# Agent Note: 货币签到

Status: implemented

## Problem

`packages/plugin/currency-checkin`（`chatluna-plugin-currency-checkin`，插件名 `chatluna-currency-checkin`）已经存在，也是[货币插件包](./2026-12-15-currency-pack.zh.md)的成员，但没有笔记记录它的行为。每日签到通常是机器人开启的第一个收入来源，所以在插件包把它作为默认成员发出去之前，需要把奖励规则、日期边界和防重复机制写清楚。

## Proposal

签到插件只是账本的一个轻量使用者：自己不保存余额，只基于 `chatluna_currency` 的原语实现（[货币系统](./2026-12-14-currency-system.zh.md)）。

- **注入：** `chatluna_currency`、`model`、`database`。账本类型来自对 `chatluna-plugin-currency` 的纯类型导入；按货币插件包笔记，它会改为 peer 依赖。指令在 `src/commands.ts` 中通过 `ctx.inject(['koishi'], ...)` 注册；注入后的上下文没有 `ctx.command` 时打一条 error 日志，而不是静默跳过注册。
- **指令：** 通过注入的 Koishi 上下文调用 `ctx.command('chatluna.currency.checkin')` 注册，别名 `签到`、`checkin`、`signin`。
  - 账户为 `user:<koishi uid>`；会话没有用户 id 时回复 `.no-user`。
  - 作用域来自 `chatluna_currency.resolveSessionScope(session)`，签到跟随账本的全局、按群或联盟作用域设置。
  - 回复使用 `src/locales/{zh,en}.yml` 里的 `.already`、`.success`、`.success-bonus`。
- **日期边界：** 日期键是 `config.timezone`（默认 `Asia/Shanghai`）下的 `YYYY-MM-DD`，由 `formatDateInTimeZone` 计算；时区无效时退回 UTC 日期。
- **奖励：**
  - `base` 是 `[minReward, maxReward]` 内的均匀随机整数（`crypto.randomInt`）；上下限颠倒时会交换，并至少为 1。
  - 连续天数大于 1 时，`bonus = min((streak - 1) × streakBonus, maxStreakBonus)`。
  - 上一条记录的日期是昨天时连续天数加一，否则从 1 重新开始。
- **入账：** 一次 `gain`，参数为：
  - `currency: config.currency`，留空时用账本的 `defaultCurrency`；
  - `scope`；
  - `source: 'checkin'`；
  - `key: checkin:<scope>:<account>:<date>`。

  账本的幂等键唯一，所以即使指令并发，同一天第二次签到也不会再入账；返回 `false` 时报告为“已签到”。
- **状态：** 表 `chatluna_currency_checkin` 主键为 `(account, scope)`，列为 `lastDate`、`streak`、`total`、`updatedAt`，在入账提交之后写入。
- **配置默认值：** `currency: ''`、`minReward: 10`、`maxReward: 50`、`streakBonus: 2`、`maxStreakBonus: 20`、`timezone: 'Asia/Shanghai'`。
- **API：** 导出 `performCheckin(ctx, config, account, scope?, now?)`，供测试和通过其他入口（WebUI、按钮）提供签到的插件使用，返回 `CheckinResult`。

## Alternatives considered

- **把签到放进账本包。** 按货币系统的原则否决：签到奖励、周期重置、商店都是基于账本原语的独立插件。
- **每天一行的表，而不是每个账户和作用域一行。** 否决：连续天数只需要上次日期，而账本已经把每次入账记为 `source: 'checkin'` 的流水。
- **只支持固定奖励。** 否决：把 `minReward` 和 `maxReward` 设成一样就是固定金额。
- **使用服务器本地午夜。** 否决：机器人常跑在 UTC 容器里，用户却在其他时区，所以时区可配置。

## Acceptance criteria

- `tests/checkin.test.ts` 保留现有用例：每天只奖励一次并拦截重复签到、连续加成封顶及断签后重置、按群作用域隔离。
- 新增三个用例：
  - 每次奖励都落在 `[minReward, maxReward]` 加上加成的范围内；
  - 日期键在 `config.timezone` 的午夜切换，而不是 UTC；
  - 两次并发调用只入账一次。
- 入账与状态写入之间崩溃的情况见下面的风险，并写进 README。

## Risks

- **状态在入账之后写入。** 如果 `gain` 提交后、写 `chatluna_currency_checkin` 之前进程退出，当天奖励已发放，但 `lastDate` 还停在前一天。当天重试会命中幂等键并报告“已签到”，却不会修正这一行；第二天的连续天数会从 1 重新开始。把状态写入挪到入账之前，或从账本的 `checkin` 流水推导连续天数，都能消除这个窗口。暂不处理，因为窗口只有一次数据库往返，损失的只是连续天数。
- **账本里的原因是中文字面量**（`每日签到`、`第 N 天连续签到`），WebUI 按原样显示。要本地化需要账本支持按语言的原因字段，不在本笔记范围内。
