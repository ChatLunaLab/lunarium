# Agent Note: 多机器人运维插件包（共享记忆 #601 + 平台请求审核 #620）

Status: implemented

## Problem

在多机器人（主号 + 备用号或同实例多账号）场景下，ChatLuna v2 存在两类高频运维需求：

1. **多 Bot 共享记忆与人物印象（#601）**：默认路由和会话键包含 `selfId`，主号掉线切到备用号时无法延续已保存的会话记忆、角色聊天记忆与人物印象；不同机器人拿到独立 `openid` 时需要显式映射而非按昵称猜测；存量数据接入需要先预览冲突再决定合并策略，且不能破坏会话和权限隔离。
2. **平台请求审核易用性与多机规则（#620）**：原有内置 `platform-requests` 需要手写 `satori:<platform>:<bot>:user::<user>` 路由键且每类申请仅支持单一目标，无法按机器人分别配置审核会话或一键指向所有者私聊。

按 ChatLuna v2 的插件生态分层，这两项能力更适合作为独立可插拔插件放在 `lunarium` 中，并以 `chatluna.bundle` 插件包的形式供用户一键安装。

## Decision

在 `lunarium` 中新增四个包组成多机器人运维套件：

1. **`packages/service/shared-memory`（`chatluna-plugin-shared-memory`）**：
   - 提供 `chatluna_shared_memory` 服务，支持配置与数据库（`chatluna_shared_memory_groups`、`chatluna_shared_memory_bindings`）持久化管理显式共享组与跨账号用户映射。
   - 通过核心仓新增的 Cordis 4 waterfall / bail 钩子（`memory/resolve-scope`、`character/resolve-chat-memory`、`character/resolve-person`、可选 `chat/resolve-bot`）无侵入接入；停用插件立即恢复隔离。
   - 提供 `previewAdoption()` / `adoptChatData()` 与 `previewBindingAdoption()` / `adoptBindingData()` 冲突预览与迁移接口，以及动态机器人选择器 `shared-memory:bots` 和 Koishi 管理员命令（`shared-memory.list` / `.preview` / `.adopt`）。
2. **`packages/plugin/shared-memory-webui`（`chatluna-plugin-shared-memory-webui`）**：
   - 双端 WebUI 插件（路由 `/shared-memory/:tab?`），提供「共享组」「跨账号用户映射」「存量数据接入」三标签管理页、成员状态与影响提示、冲突预览和一键接入操作。
3. **`packages/plugin/platform-requests`（`chatluna-plugin-platform-requests`）**：
   - 从主仓拆出并升级，提供 `chatluna_platform_requests` 服务（实时待处理申请列表、数据库+配置规则管理、动态候选去向列表），通过 `ctx.schemas.define` 提供动态机器人下拉与行内联动的审核会话下拉，支持按机器人优先匹配 + `*` 兜底规则、验证信息过滤、自动同意/拒绝/忽略与 AI 审核、`platform-requests/before-handle` 拦截钩子及旧 `destinations` 自动迁移。
   - 审核会话联合类型带 `role('platform-requests:destination')`，每个候选项在 `meta.extra` 中附带 `group`（`owner` / `direct` / `guild`）、`title`、`detail` 和 routing peer 库中的 `avatar`；没有 WebUI 扩展时仍退化为普通下拉。「适用申请类型」与「处理方式」的选项文案通过配置 i18n 的 `$inner` 列表本地化，因为 Schemastery 只按位置读取联合选项的标签。
4. **`packages/plugin/platform-requests-webui`（`chatluna-plugin-platform-requests-webui`）**：
   - 双端 WebUI 插件（路由 `/platform-requests/:tab?`），与 `shared-memory-webui` 共同归入独立侧边栏分组「多机器人」（`group: 'multibot'`、`groupTitle`），提供「待处理申请」实时审批列表、「处理规则」可视化配置页以及首页待办提醒卡片。
   - 通过 `@chatluna/ui-client/client` 的 `registerReactFormExtension` + `lazySlot` 懒加载注册 `platform-requests:destination` 角色的 SchemaForm 扩展 `DestinationField`，并与「处理规则」弹窗 `RuleDialog` 共用 `DestinationPicker`：基于 `@chatluna/ui-kit` 的 `Picker` 按「主人私聊 / 私聊 / 群聊 / 手动填写」分组并可搜索，条目和触发按钮显示对端头像（加载失败时退回分组图标）；角色名以字符串内联，避免客户端打包服务端代码。
5. **`packages/pack/multibot`（`chatluna-plugin-multibot-pack`）**：
   - 无代码 `chatluna.bundle` 插件包（`cordis.exports: { ".": null }`），聚合上述四个成员，用户可在插件市场一键安装并按需勾选启用。

## Alternatives considered

1. **把共享记忆与平台请求塞进同一个单体插件**：拒绝——两项能力正交，拆分后用户可单独启用其一，同时通过 `chatluna-plugin-multibot-pack` 获得一键安装体验。
2. **在 `shared-memory` 中按用户昵称自动合并不同账号的印象**：拒绝——昵称易重名且可被冒充，坚持管理员显式维护跨账号映射，未映射账号保持隔离。

## Consequences

- `chatluna-plugin-shared-memory`、`chatluna-plugin-shared-memory-webui`、`chatluna-plugin-platform-requests` 与 `chatluna-plugin-multibot-pack` 已接入 `lunarium/tsconfig.json` 与 `lunarium/README.md`，新增 `lunarium/vitest.config.ts` 支持 `.yml` 国际化文件在单测中直接运行。
- 三个代码包均通过 `tsc -b`、`yakumo build`、`oxlint`、WebUI 客户端打包与 `vitest` 测试（10/10）。
