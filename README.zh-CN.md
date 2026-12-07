<h1 align="center">
  <img src="assets/brand/dag-wordmark.svg" alt="DaG" width="300" />
</h1>

[English](README.md) | 简体中文

DaG 是桌面 Chrome 上的 Gemini 阅读和对话整理工具。左侧的「文件夹」与 Gemini 的 Notebooks、All 并列，可独立收起。右侧的短线标出每次提问和当前阅读位置。点 Chrome 工具栏中的 DaG 可调整正文宽度、字号、最大标题和行距。

在工具栏面板右上角语言菜单中可选择 **Auto**、**English** 或 **简体中文**。默认 **Auto** 跟随 Chrome，其他语言使用英文。

## 安装

需要桌面版 Chrome 135 或更新版本，并安装 [Bun](https://bun.sh/)。在本目录运行 `bun install --frozen-lockfile` 和 `bun run build:dag`，然后在 Chrome 扩展管理页开启开发者模式，加载 `dist_dag`。DaG 的公钥沿用旧版本。在同一 Chrome 配置里更新时保留原扩展记录，避免卸载清空本地存储。

更新本地构建后，在 `chrome://extensions` 找到 DaG，点一次重新加载。DaG 会重新接入已打开且有网站访问权限的 Gemini 标签页，可以留在原对话继续输入。工具栏面板顶部显示当前版本。拖动排版滑块时，已打开页面上的正文会同步变化。

已有 DaG 文件夹会从当前扩展和相应帐号的旧存储读取。使用另一份 Voyager 扩展时，从 Voyager 导出 Gemini 文件夹 JSON，在 DaG 左侧「文件夹操作 → 导入文件夹」合并。归档只改变文件夹归属。删除文件夹会保留 Gemini 对话，批量删除对话则会操作 Gemini 自己的删除菜单。

## 使用

- 点 Chrome 工具栏中的 DaG 可切换阅读预设（紧凑 / 标准 / 宽屏，标准正文宽度 830px）或展开微调滑块，也可按需开关额度悬浮窗、右侧提问目录、消息时间、公式点击复制、Mermaid 图表渲染与完成提醒。
- 在文件夹的更多菜单中添加已有对话，或选择「在这里开新对话」，发送第一条消息后完成归档。悬停被截断的长标题可在侧栏右侧查看完整标题。
- 在工具栏记住 Gemini 当前选中的模型，以后在同一帐号打开新对话时尝试选用。手动选择优先。
- 草稿按帐号和会话保存在本机。开启「显示消息时间」后，历史提问显示 Gemini 加载记录时提供的轮次创建时间。网页提供的消息时间、本机观察到的发送和回答完成时间也可以显示，悬停可查看来源。
- 悬停右侧短线可预览问题，点击可跳转。键盘聚焦短线后可用上下键浏览，按 Enter 跳转。从工具栏的「导出内容」选择要导出的消息。
- 在导出面板勾选消息，可导出 Markdown、JSON、PDF 或 PNG 长图。PDF 使用 Chrome 打印面板。只勾选一条 Gemini 回答时，面板会显示「复制为图片」。
- 打开 Canvas 文档后可复制 Markdown。打开 Deep Research 面板后可选干净版或附来源版。无法由 Pele 渲染的 Mermaid 保留源码。
- 点击额度悬浮窗中的「刷新用量」，DaG 会在后台标签打开当前帐号的 Gemini 官方限额页，将读数和读取时间显示在原对话中，然后关闭临时标签。也可以点「查看官方用量」直接打开页面。回答结束时沿用最近一次读数。
- 完成提醒由 Chrome 发送，可在工具栏开启。

## 开发

`bun run dev:dag` 监听源码并重新构建 `dist_dag`，要在 Chrome 中使用新构建，仍需在扩展管理页重新加载 DaG。`bun run test` 使用一个测试进程。`bun run typecheck` 和 `bun run lint:check` 检查 TypeScript 与代码规范。扩展权限和匹配域名见 [manifest.dag.json](manifest.dag.json)。

发布前先在 Chrome 验证本地 `dist_dag`，提交对应源码，再运行 `bun run release:package`。命令直接打包这份目录，并将 ZIP 内容与当前提交的干净构建逐文件比对。为验证过的提交打标签，上传 `.build/releases/` 下的 ZIP，再核对 GitHub 附件的 SHA-256 与命令输出一致。

DaG 按 [GPL-3.0](LICENSE) 分发。改编代码和依赖的来源见[第三方声明](THIRD_PARTY_NOTICES.md)。
