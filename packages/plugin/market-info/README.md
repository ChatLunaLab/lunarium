# chatluna-plugin-market-info

ChatLuna 插件市场信息查询与订阅。

基于上游 [koishi-plugin-market-info](https://github.com/koishijs/koishi-plugin-market-info)
（MIT，Copyright (c) 2020-present Shigma）重写，改用 ChatLuna 的插件市场生态：

- 索引来自 `@chatluna/market`（`ctx.chatluna.market`），不再自行请求上游的 `registry.koishi.chat`。
- 更新推送跟随 `@chatluna/market` 的刷新周期（默认 30 分钟），并在空闲回收后按该周期自动触发非强制刷新。
- 订阅关系写回插件配置（`rules`）并通过 `ctx.fiber.update` 落盘，重启后保留；该字段在 WebUI 中隐藏，只由指令维护。
- 支持**源选择**：`sources` 配置市场源名称，留空表示监听全部源。

## 指令

| 指令                         | 说明                           |
| ---------------------------- | ------------------------------ |
| `chatluna.market` / `market` | 查看当前监听范围内的插件数量   |
| `chatluna.market <name>`     | 查看插件详情（包名或短名）     |
| `chatluna.market -r`         | 订阅本频道的市场更新（权限 3） |
| `chatluna.market -R`         | 取消本频道的订阅（权限 3）     |
| `chatluna.market -f`         | 立即强制刷新市场（权限 3）     |

## 配置

| 配置项            | 默认    | 说明                                                                                                                                 |
| ----------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `sources`         | `[]`    | 监听的源名称，留空表示全部源。内置源为 `cordis`、`chatluna`、`koishi`，`@chatluna/market` 的 `urls` 配置追加的源名为 `custom:<序号>` |
| `showDeletion`    | `false` | 是否推送被删除的插件                                                                                                                 |
| `showPublisher`   | `false` | 新增插件时是否显示发布者                                                                                                             |
| `showDescription` | `false` | 新增插件时是否显示描述                                                                                                               |

`rules` 为隐藏字段，记录订阅的 `platform` / `selfId` / `channelId` / `guildId`，由 `-r` / `-R` 维护。

## 启用

在 `chatluna.yml` 的扩展分组中加入：

```yaml
- id: chatluna-market-info
  name: chatluna-plugin-market-info
```

需要 `@chatluna/market`、`koishi` 与 `satori` 服务。
