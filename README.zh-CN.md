<p align="center">
  <img src="assets/brand/dag-wordmark.svg" alt="DaG" width="280" />
</p>

<p align="center">
  <strong>在 Chrome 和 Firefox 上为 ChatGPT 提供阅读与导出，也支持 Chrome 上的 Gemini 和 Firefox 上的 Claude。</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

## ChatGPT（Chrome 和 Firefox）与 Claude（Firefox）

在项目根目录运行 `bun install --frozen-lockfile`，再按浏览器构建并安装。

| 浏览器 | 构建命令 | 安装方法 |
| :--- | :--- | :--- |
| Chrome 135+ | `bun run build:dag` | 打开 `chrome://extensions`，开启开发者模式，加载已解压的扩展程序 `dist_dag` |
| Firefox 140+ | `bun run build:firefox` | 打开 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件」，选择 `dist_firefox/manifest.json`。重启后需重新载入 |

打开 `chatgpt.com` 上已保存的对话（含项目或自定义 GPT 中的对话），或在 Firefox 打开 `claude.ai` 对话，点击工具栏中的 **DaG**。Chrome 下安装或重载扩展后会自动重连已打开的 Gemini 与 ChatGPT 标签页；Firefox 临时载入附加组件后请刷新已打开的页面。右上角的语言菜单对这个浏览器中的所有支持站点生效。阅读设置、功能开关、星标和时间记录按站点分别保存在本机。

- **阅读排版**提供紧凑、标准和宽屏三档。展开「微调」可以分别调整正文宽度、字号、标题大小与行距。设置实时生效并保存在本机。
- **提问目录**默认开启。右侧按原顺序收录浏览过的提问。悬停可以预览和加星，点击或用 `↑` / `↓` 和 `Enter` 跳转，目标提问会短暂高亮。
- **消息时间戳**默认关闭。开启后优先显示页面提供的消息时间，也可显示本机观察到的发送或回答完成时间。悬停可查看来源，缺少可靠时间的旧消息留空。
- **导出对话**默认选中全部消息，可逐条筛选或仅选回答。支持复制 Markdown、下载 Markdown 或 JSON、下载**压缩包（Markdown + 图片附件）**（包含带 YAML frontmatter 索引的 `conversation.md` 与 `attachments/` 图片目录，适合 Obsidian 预览与交付给 Coding Agent）、打印或保存为 PDF、导出 PNG 长图。只选中一条回答时可复制为图片。对于分段加载的对话，打开导出窗口时会滚动补读历史消息，再恢复阅读位置。页面提供编号或总数时，DaG 会检查缺失的消息。ChatGPT 未提供总数时，建议导出前核对第一条和最后一条消息。独立的 Canvas 和 Artifact 文档请使用站点自带的导出。
  Chrome 版 Gemini 和 ChatGPT 的压缩包还会收录所选消息中可下载的上传文件和生成文件。已识别但下载失败的附件会在 Markdown 中标明。若 Gemini 尚未加载附件历史，可刷新对话后重试。
- **仅限 ChatGPT**。在[已归档对话](https://chatgpt.com/settings/archived-chats)搜索框旁点 **DaG · 批量删除**，逐条勾选或全选当前已加载的普通对话，核对后确认。只有原生提供删除按钮的普通对话可选。删除无法撤销，沿用原生确认框的文件删除选项，默认可能同时删除文件。关联的定时任务可能暂停。停止只会阻止后续操作，无法撤回已提交的删除。

## Chrome 上的 Gemini

### 阅读排版与长文导航
- **实时排版控制**：在工具栏弹窗一键切换**紧凑**、**标准**（`830px`）与**宽屏**预设，或展开**微调**实时拖动正文宽度、字号、行高与标题缩放比例。
- **右侧提问目录**：右侧短线标出每一轮提问与当前阅读进度；支持悬停预览、点击跳转以及键盘聚焦后用 `↑` / `↓` 与 `Enter` 快速定位。
- **公式复制与 Mermaid 图表**：点击已渲染的数学公式即可复制 `$...$` / `$$...$$` LaTeX 源码；自动将代码块中的 `mermaid` 渲染为矢量图表，并支持一键切换查看源码。

### 文件夹工作区
- **原生级侧栏归档**：在 Gemini 侧栏 `All` 上方提供独立可折叠的多级文件夹；支持同级拖拽排序，已归档会话自动在 `All` 列表中隐藏降噪。
- **高效整理流**：支持在任意文件夹内直接发起新对话（发送首条消息后自动完成归档）、将侧栏会话拖入文件夹、悬停查看被截断的完整长标题，以及复用 Gemini 原生删除流程批量清理会话。

### 防丢草稿与会话工具
- **草稿保护**会按帐号和会话在本机保存文字与光标位置。不同标签页的新对话各有一份草稿，发出第一条消息后就能接着写下一条。发送未确认时，点「查看副本」或「文件夹操作 → 找回待确认的消息」，可以复制原文，也可以放回空输入框。重发前请先核对对话记录。
- **常用模型记忆**：按帐号记住偏好的 Gemini 模型，打开新对话时自动切换，且绝不覆盖手动临时选择。
- **时间戳、用量悬浮窗与完成提醒**：支持展示服务端轮次创建时间或本机记录的发送/完成时间；支持在后台静默刷新当前帐号的官方使用限额；支持后台回答完成时推送 Chrome 系统通知。

### 多格式无损导出
- **按需勾选导出**：自由勾选任意问答轮次，导出为 **Markdown**、**压缩包（Markdown + 图片附件）**（标准 `conversation.md` + `attachments/`，适合 Obsidian 与 Coding Agent 读取）、**JSON**、**PDF**（调用浏览器打印排版）或**全长高清 PNG**；单选一条回答时可直接**复制为图片**。
- **Canvas 与 Deep Research 提取**：一键将打开的 Canvas 文档复制为 Markdown，或导出干净版 / 附带引用来源版的 Deep Research 研究报告。

## Chrome 版安装与升级

需要桌面版 **Chrome 135+**（或同内核 Chromium 浏览器）。DaG 工具栏弹窗右上角可切换 **Auto**（跟随浏览器）、**English** 或 **简体中文**。

### 方式一：从 Releases 安装（推荐）
1. 前往 [Releases](https://github.com/easyrev/DaG/releases) 下载最新的 `DaG-*-chrome.zip` 并解压到本地固定目录。
2. 打开 `chrome://extensions`，开启右上角**开发者模式**，点击**加载已解压的扩展程序**并选择解压目录。
3. 后续升级时，直接将新版文件覆盖解压到同一目录，在 `chrome://extensions` 中点击一次**重新加载**即可保留全部本地数据。

### 方式二：从源码构建
需预先安装 [Bun](https://bun.sh/)。

```sh
git clone https://github.com/easyrev/DaG.git
cd DaG
bun install --frozen-lockfile
bun run build:dag
```

构建完成后，在 `chrome://extensions` 中加载生成的 `dist_dag` 目录即可。

<details>
<summary><strong>数据备份与旧数据导入</strong></summary>

- 可随时通过侧栏「文件夹操作 → 导出 / 导入文件夹备份」保存或合并 JSON 备份文件。
- DaG 默认导出 `dag.folders.v1` 格式，并向下兼容旧版 Gemini 文件夹备份 JSON。合并时以当前已有归属优先；在 DaG 中移除文件夹仅解除归档关系，不会删除 Gemini 中的原始对话。

</details>

## 隐私与架构设计

- **100% 本机存储**：文件夹、草稿、模型偏好与时间戳完全保存在本机——权威数据存储于扩展本地 `chrome.storage`，同时在 `gemini.google.com` 同源 `localStorage` 维护一份本地文件夹防丢镜像以支持重装恢复；无任何云端同步、遥测上报或第三方请求。
- **站点权限**：两个版本都访问 `chatgpt.com`，从当前页面读取对话。Chrome 版还访问 Gemini，系统通知按需授权。Firefox 版还访问 Claude。PDF 和 PNG 在本机的扩展页面生成。两个构建分别使用 [Chrome 清单](manifest.dag.json) 和 [Firefox 清单](manifest.firefox.ts)。
- **Shadow DOM 样式隔离**：侧栏、目录、对话框与用量悬浮窗均挂载于独立 Shadow Root（`adoptedStyleSheets`），不污染宿主页面 DOM 与样式。

## 开发与可复现发布

| 命令 | 说明 |
| :--- | :--- |
| `bun run dev:dag` | 监听源码变更并增量构建 `dist_dag` |
| `bun run test` | 运行 Vitest 单元测试与交互工作流集成测试 |
| `bun run typecheck` | 运行严格 TypeScript 类型检查（`tsc --noEmit`） |
| `bun run lint:check` | 使用 `oxlint` 检查代码规范 |
| `bun run format:check` | 使用 `oxfmt` 校验代码格式 |
| `bun run release:package` | 校验 `dist_dag` 与 `dist_firefox` 和当前提交干净构建逐文件一致并打包输出 SHA-256 |

发布前运行 `bun run release:package` 会在临时沙盒中检出当前 `HEAD` 重新干净构建，并与本地 `dist_dag`、`dist_firefox` 逐文件比对无误后输出 `.build/releases/` 发布包及 SHA-256 摘要。

## 致谢

DaG 早期曾受 [Voyager](https://github.com/voyager-crew/voyager) 启发并由其复刻起步，现已发展为独立的本地优先扩展项目。

## 开源协议

本项目基于 [GNU General Public License v3.0](LICENSE) 分发；打包产物中的运行时第三方依赖许可证声明在构建时自动生成于 `dist_dag/third-party-licenses.md`。
