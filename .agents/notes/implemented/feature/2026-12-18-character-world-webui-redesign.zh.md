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
- `defineWorldTables` 通过 `ctx.get('model')` 同步注册表结构，不再放在嵌套的 `ctx.inject(['model'])` 子插件里；后者晚于构造函数中
  首次 `WorldStore.load()` 挂载，导致 `cannot resolve table "chatluna_world"`。
- `instantiateObject` 遇到未知规格键时直接抛错，不再静默放置第一个内置规格；`character-world.object.add` 传错键会
  明确失败。
- 外卖从送达转为开吃时，模拟器释放原物件，并让居民坐到用餐房间里的家具上。

### 页面骨架

- `client/page.tsx` 采用 house 标签页布局：固定的 `bg-glass-page` 页头（`PageHeader` + `TabsList`），其下内容区
  与检查器 `aside`（`lg:w-88`）各自独立滚动；检查器改为平铺面板，不再嵌套卡片。
- 页头只保留居民切换、带 tooltip 的设置图标按钮和一个主按钮「快进 30 分钟」；点外卖与送礼改由检查器打开。
- 对话框、toast 与占位文案移入 `client/locales/{zh,en}.yml` 的 `page.*`、`delivery.*`；快捷菜品预设是发给服务端
  的订单内容，仍留在代码中。

### 时间线

- `client/timeline-view.tsx` 每位居民只显示一个状态徽章，按优先级取熟睡、起床气、外卖其一。
- 新增从 `dayStartHour` 起算的 24 小时总览条，标出当前时刻，点击即跳到对应时段；列表会把当前时段滚入视野，当前
  时段的竖条改用主色，不再显示英文 `NOW`。
- 「调整日程」「重新生成」放进日程 `Section` 的 actions；时段类型、记录图层，以及此前缺失的 `timeline.events` /
  `timeline.applyPlan` 都改为 locale 文案。

### 检查器

- `client/inspector.tsx` 的居民面板标题行显示「心情 · 房间 · 活动」；精力、饱腹、心情三条只出现一次，折叠区只放
  其余数值和心绪；外卖收成一行状态；所有操作统一为 `xs` outline 按钮。
- 驱动模式、时段类型、实体类型、物品类型分别通过 `driverModes.*`、`kinds.*`、`objectKinds.*`、`itemKinds.*`
  渲染；房间归属显示居民名而非预设 id；去掉了裸 `void` 调用。

### 房间视图

- `client/room-view.tsx` 的房间归属显示主人的名字（或「公共空间」），不再直接显示 `ownerPresetId ?? 'COMMON'`；
  门只在自身 `deliveryWaiting` 状态为真时显示外卖标记，不再因任意居民外卖到达而亮起。
- 天气兜底文案、居民状态与外卖简写都来自 locale。
- 每张房间卡片绘制等距 SVG 场景（`client/iso-room.tsx`），取代物件按钮网格。地板与北、西两面墙沿用服务端的 8×6 网格；
  落地物件按 `pos.x/y/w/d` 拉伸成立体块并由后往前绘制，挂墙物件是对应墙段上的面板。居民以头像标记出现在当前所用物件处；
  夜间整体变暗，有人醒着时亮起暖光。物件与居民仍是可聚焦、带 tooltip 的按钮，场景下方的居民标签保留为文字列表。求解器
  之前保存的物件以 1×1 方块显示在原中心点。

### 向导

- `client/wizard.tsx` 由左右两张卡片改为居中单列（`max-w-3xl`）的两步流程。设置步骤依次是入住角色、模拟模式、
  规划模型，以及一行可见的「使用模型生成」`SettingRow`；空间形态、名称和补充说明收进折叠区。预览步骤为
  `DraftEditor`，包含带标签的名称与简介、房间和私物。底部操作栏放返回/取消、重新生成和确认入住。
- 房间与物品归属显示居民名（或「公共空间」），不再显示原始预设 id。模式与空间形态下拉用常量列表 `find` 收窄取值；
  所有文案来自 `wizard.*`。

### 房间布局求解器

- 每个 `BUILTIN_OBJECT_SPECS` 条目都带 `layout: LayoutHint`：要么是挂墙（`side`、`w`），要么是落地占地（`w`、`d`，
  可选 `zone`：`wall`、`corner`、`center` 或 `near:<specKey>`）。
- `src/layout.ts` 的 `layoutRoom(seed, items)` 在 8×6 的 `ROOM_GRID` 上用带种子的伪随机数排布单个房间，同一房间 id
  总得到同一布局。门优先占据所在墙的中段，其余挂墙物件取空闲墙段，0 号格作为两面墙共用的墙角保持空闲。落地物件按面积
  从大到小放置，`near:` 物件最后放。每个候选位按 zone 打分，且不得压住门口格、必须让所有已放物件都紧邻一格从门口
  可达的空地；都不满足时依次退回任意空闲矩形、重叠最少的矩形，绝不丢弃物件。
- `WorldObject.pos` 改为 `WorldObjectPos`：房间百分比坐标的中心点，外加可选的 `w`/`d` 占地格数与 `wall`。json 列
  无需迁移，没有占地信息的旧物件照常可用。
- 物件持久化其来源规格 `specKey`。`objects.ts` 的 `arrangeObjects(seed, objects)` 把每个物件的规格布局提示（插件
  物件与旧物件退回 1×1 落地）交给 `layoutRoom`。建世界时每个房间以房间 id 为种子排布；`regenerateRoom` 换新种子重排；
  `addObject` 连同新物件一起重排所在房间，因此添加物件的 action 不再接受 `pos`。卧室不放门，因为外卖与外出都取世界中
  第一扇 `door`。
- LLM 建世界时，每位居民可从 `bootstrap.ts` 的 `BEDROOM_OPTIONALS` 中挑选 `furniture` 键；未知键被忽略，挑空则保留全部
  可选家具。`BEDROOM_ESSENTIALS`（床与手机）始终放置，因为睡眠与外卖依赖它们。模型只决定放哪些家具，位置仍由求解器决定。

## Alternatives considered

- 只在 WebUI 里校验外卖：能藏住坏数据，但它仍会破坏提示词和 tick。
- 在自主 LLM 调用期间给角色加锁：需要跨 tick 与 action 路径的锁；写入本身是单次 upsert，写前重读已足够。

## Consequences

- 旧世界里的坏订单会在下次加载时消失，不再显示为 `undefined`。
- 居民睡着后才返回的自主行动会被丢弃，且不计入每日 LLM 预算。
