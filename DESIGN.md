# Syntax Garden — Admin Design Notes

后台沿用主站的 VS Code Workbench 语言：低饱和表面、语义色变量、等宽小标签、紧凑行高。以下约定只约束 `/admin/*`。

## 工作台骨架

- `.admin-shell` 固定为 `100dvh`，`overflow: hidden`；只有 `.admin-content` 纵向滚动。侧栏、topbar 不随内容滚走。
- 侧栏固定 240px，按「内容 / 用户与反馈 / 工具与监控 / 站点」分组；分组标题使用 9px 等宽大写标签。
- topbar 只放面包屑、语言、主题与「打开站点」；页面级主操作放在 `.admin-header`，不在 topbar 重复「新建文章」。
- 移动端 ≤980px：侧栏变为 `top: 0; bottom: 0` 的抽屉，遮罩覆盖全屏。

## 密度与表格

- 表格统一包在 `.table-scroll` 中；`.data-table` 最小宽度 1040px，窄屏整表横向滚动，不裁切列。
- `.admin-content` 永远禁止横向滚动（`overflow-x: hidden`）。任何新表格都必须自带 `.table-scroll`；合集/用户等长列表的 grid/flex 子项要同时设置 `min-width: 0` 与 `text-overflow: ellipsis`，否则长中文标题会把整页顶宽。
- 行高目标 44–58px；操作按钮 28px 高，除「编辑」外使用图标 + `title`/`aria-label`，避免文字按钮堆叠。
- 状态使用 `.badge`，必须 `white-space: nowrap`；slug、日期、阅读时长等短字段不换行。
- 列表页优先提供一行紧凑筛选（搜索 + 状态 + 计数），不做多层面板跳转。

## 表单

- `.meta-row > label` 内不要直接混排文本与 `span.req`；必填星号放在 `.field-label` 内。
- 含多个复选框/内层 label 的字段使用 `.meta-field` 容器，禁止 `label` 嵌套 `label`。
- 复选框不要继承 `input { width: 100% }`；`.category-options .tag input` 固定 `width: auto; flex: none`。
- 带文字的工具按钮使用 `.toolbar-toggle`，不要套用 30px 方形按钮宽度。
- 长表单页（文章编辑器 / 站点设置 / 站点内容）桌面端使用 `.admin-header.is-sticky`，保存操作始终可达；移动端不吸顶。

## 设置与用户

- 设置页按 `.settings-section` 分区：站点基础 / 小游戏裁判 / 外观与自定义 CSS；每区内部再用 `.settings-grid`。
- 用户管理使用紧凑行：默认只显示身份、统计与操作按钮；个签、警告、标签一次只展开一个 `.commenter-detail`。
- 评论搜索作为用户页的二级标签，不额外占用底部折叠面板。

## 文案与主题

- 后台文案统一放在 `src/lib/i18n-messages/domains/admin.ts`，zh/en/ru 键与占位符保持一致；改完运行 `pnpm check:i18n`。
- 所有颜色/边框/表面使用 `src/styles.css` 的语义变量，确保明暗主题一致。
- 不再新增装饰性渐变、无意义卡片或重复 CTA；状态反馈优先用文字 + 语义色，不依赖纯色块。
