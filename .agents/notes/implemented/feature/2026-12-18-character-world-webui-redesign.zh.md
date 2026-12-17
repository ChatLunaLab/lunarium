# Agent Note: 角色世界 WebUI 重做

Status: implemented

## Problem

角色世界 WebUI（时间线、房间、建世界向导）偏离了 house WebUI 风格：整页一起滚动且检查器 sticky，页头按钮互相抢主次，
原始 id 与枚举直接出现在界面上，部分 locale key 缺失。房间视图是固定百分比坐标的卡片网格，家具会重叠，居民也和
正在做的事脱节。

界面还暴露了数据问题：
- 外卖显示 `undefined`：持久化的订单从未校验。
- 居民可能「睡着却在吃饭」：自主行动在耗时的 LLM 调用之前取了角色快照，调用结束后整体写回，覆盖了期间 tick 的变化。
- 自主行动或开始吃外卖后，居民所在房间与所用物件可能不一致。

## Decision

### 数据一致性

- `WorldStore.load()` 丢弃没有菜名、状态未知或 `arrivesAt` 非有限值的 `activeDelivery`（`database.ts` 中的
  `isValidDelivery`）。
- `AutonomousRunner.runForResident` 在拿到 LLM 决策后从 store 重新读取角色；若期间已睡着则以 `sleeping` 中止；
  写回时 `currentRoomId` 与 `currentObjectId` 一起移到目标物件所在房间。
- 外卖从送达转为开吃时，模拟器释放原物件，并让居民坐到用餐房间里的家具上。

## Alternatives considered

- 只在 WebUI 里校验外卖：能藏住坏数据，但它仍会破坏提示词和 tick。
- 在自主 LLM 调用期间给角色加锁：需要跨 tick 与 action 路径的锁；写入本身是单次 upsert，写前重读已足够。

## Consequences

- 旧世界里的坏订单会在下次加载时消失，不再显示为 `undefined`。
- 居民睡着后才返回的自主行动会被丢弃，且不计入每日 LLM 预算。
