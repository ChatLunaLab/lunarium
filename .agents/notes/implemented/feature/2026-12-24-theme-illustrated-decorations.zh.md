# Agent Note: 主题装饰改用插画素材，移除 CSS 特效

Status: implemented

## Problem

三个 WebUI 主题包（`packages/theme/christmas`、`gemini`、`murasame`）都用通用 CSS 特效装饰原生控件：圆角的侧栏当前项左侧
嵌一条 2px 主色竖条，主按钮悬停和输入框聚焦时带彩色弥散光晕；圣诞主题还给每张卡片、每个按钮和输入框加了金色描边、渐变顶线
和手写的内联 SVG 饰品。这些效果像填充物，不像主题本身的一部分；它们在每个控件实例上重复出现，也和各主题自带的插画立绘风格
不搭。

圣诞主题还在 `chatluna-theme` 层给按钮设置了 `position: relative; overflow: hidden`。该层优先级高于工具类，可能覆盖按钮上
的定位工具类。

## Decision

### 三个主题共同的改动

- 侧栏当前项只保留原生的滑动高亮，删除 `inset 2px 0 0 0 var(--primary)` 规则。
- 删除主按钮和输入框上的彩色弥散光晕。输入框聚焦态只有主色描边加 2px 外环。
- `gemini` 保留主按钮的蓝紫渐变填充，仍由原有的 `glow` 偏好控制；设置项文案改为描述渐变，不再称为微光。

### 圣诞主题

- 装饰改为随包分发的插画素材（`client/assets/*.webp`），画风与小猫立绘一致：可平铺的松枝花环、两组交替的彩灯、三种雪花、
  冬青、圣诞帽和积雪。素材以立绘为风格参考生成，再抠成透明底，包内不含第三方美术资源。
- `client/artwork.ts` 导入素材，并在 `CHRISTMAS_ARTWORK_CSS` 中以 `--xmas-*` 自定义属性暴露。`client/styles.ts` 只引用这些
  属性，因此在没有打包器的 Node 测试中仍可导入。`client/index.ts` 把两段样式拼成一份注册。
- 只装饰页面上单独出现的元素，全部受 `festiveControls` 偏好控制：
  - 主按钮（`default` 变体，不含图标尺寸和 `xs`）通过带 outset 的 `border-image` 盖上积雪，不改变布局和定位；
  - 侧栏当前项在展开状态下以冬青作为尾部元素（`ThemeParts.sidebarItem`），已有尾部元素时不替换；
  - 产品 Logo 戴上圣诞帽，以帽檐中心为旋转支点，使帽檐贴合圆形标志。macOS 桌面端的花环本来就从窗口按钮右侧开始；
    其余环境用遮罩让花环在最左侧 38px 内淡出，避免盖住帽子。
- 删除 `button`、`card`、`field` 三个 `ThemeParts`，以及对背景氛围层、页面标题栏、卡片和输入框的覆盖样式。
  `--christmas-holly` 与 `--christmas-gold` 两个 token 已无人读取，一并删除。
- 顶部花环是平铺素材，上面两层彩灯通过透明度交替明暗。飘雪为 26 片素材雪花，分三个景深，只用 `transform` 做动画。两者仍遵循
  `prefers-reduced-motion`。

## Alternatives considered

- 保留竖条但改样式（缩短、加圆角）：原生高亮已经标出当前项，竖条仍是重复表达。
- 继续打磨内联 SVG 饰品：手写 SVG 达不到立绘的手绘质感，而且每张卡片一个饰品会在一页里重复几十次。
- 在 `styles.ts` 里直接导入素材：测试在 Node 中加载该模块，`.webp` 导入会失败。
- 用伪元素给按钮加积雪：需要在主题层设置 `position: relative`，会压过工具类。

## Consequences

- 卡片、输入框、页面标题栏和整体背景与默认主题一致；主题的辨识度来自配色、立绘和少量插画细节。
- 圣诞主题的浏览器包增加约 80 KB 素材，小图以 data URL 内联。
- 新增圣诞饰品只需加一张素材，并在 `client/artwork.ts` 里加一项。
- `styles.ts` 中的积雪尺寸与 `snowcap.webp` 的切片尺寸绑定（上 33px、两侧 21px）；更换素材时要同步修改 `border-image`
  的切片值。
