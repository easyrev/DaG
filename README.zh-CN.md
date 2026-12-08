<p align="center">
  <img src="assets/brand/dag-wordmark.svg" alt="DaG" width="280" />
</p>

<p align="center">
  <strong>面向 Gemini Web 的本地优先阅读排版、文件夹工作区、防丢草稿与无损导出扩展。</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

DaG 是一款专为桌面端 `gemini.google.com` 打造的轻量级 Chrome Manifest V3 扩展。它将多级文件夹管理、长对话目录跳转、实时排版微调与多格式导出原生融入 Gemini 界面——纯本机存储、无外部服务器、全部注入 UI 均通过 Shadow DOM 隔离。

## 核心功能

### 阅读排版与长文导航
- **实时排版控制**：在工具栏弹窗一键切换**紧凑**、**标准**（`830px`）与**宽屏**预设，或展开**微调**实时拖动正文宽度、字号、行高与标题缩放比例。
- **右侧提问目录**：右侧短线标出每一轮提问与当前阅读进度；支持悬停预览、点击跳转以及键盘聚焦后用 `↑` / `↓` 与 `Enter` 快速定位。
- **公式复制与 Mermaid 图表**：点击已渲染的数学公式即可复制 `$...$` / `$$...$$` LaTeX 源码；自动将代码块中的 `mermaid` 渲染为矢量图表，并支持一键切换查看源码。

### 文件夹工作区
- **原生级侧栏归档**：在 Gemini 侧栏 `All` 上方提供独立可折叠的多级文件夹；支持同级拖拽排序，已归档会话自动在 `All` 列表中隐藏降噪。
- **高效整理流**：支持在任意文件夹内直接发起新对话（发送首条消息后自动完成归档）、将侧栏会话拖入文件夹、悬停查看被截断的完整长标题，以及复用 Gemini 原生删除流程批量清理会话。

### 防丢草稿与会话工具
- **分帐号与多标签页草稿保护**：未发送草稿与光标位置按帐号和会话保存在本机；新对话发送时自动隔离并轮换标签页草稿槽位，同时在「文件夹操作 → 找回待确认的消息」中保留待确认副本，兼顾零串稿与零丢稿。
- **常用模型记忆**：按帐号记住偏好的 Gemini 模型，打开新对话时自动切换，且绝不覆盖手动临时选择。
- **时间戳、用量悬浮窗与完成提醒**：支持展示服务端轮次创建时间或本机记录的发送/完成时间；支持在后台静默刷新当前帐号的官方使用限额；支持后台回答完成时推送 Chrome 系统通知。

### 多格式无损导出
- **按需勾选导出**：自由勾选任意问答轮次，导出为 **Markdown**、**JSON**、**PDF**（调用浏览器打印排版）或**全长高清 PNG**；单选一条回答时可直接**复制为图片**。
- **Canvas 与 Deep Research 提取**：一键将打开的 Canvas 文档复制为 Markdown，或导出干净版 / 附带引用来源版的 Deep Research 研究报告。

## 安装与升级

需要桌面版 **Chrome 135+**（或同内核 Chromium 浏览器）。工具栏弹窗右上角可切换 **Auto**（跟随浏览器）、**English** 或 **简体中文**。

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
- **最小权限边界**：主机权限严格收敛于 `https://gemini.google.com/*`（详见 [`manifest.dag.json`](manifest.dag.json)）；系统通知为按需申请的可选权限。
- **Shadow DOM 样式隔离**：侧栏、目录、对话框与用量悬浮窗均挂载于独立 Shadow Root（`adoptedStyleSheets`），不污染宿主页面 DOM 与样式。

## 开发与可复现发布

| 命令 | 说明 |
| :--- | :--- |
| `bun run dev:dag` | 监听源码变更并增量构建 `dist_dag` |
| `bun run test` | 运行 Vitest 单元测试与交互工作流集成测试 |
| `bun run typecheck` | 运行严格 TypeScript 类型检查（`tsc --noEmit`） |
| `bun run lint:check` | 使用 `oxlint` 检查代码规范 |
| `bun run format:check` | 使用 `oxfmt` 校验代码格式 |
| `bun run release:package` | 校验 `dist_dag` 与当前提交干净构建逐文件一致并打包输出 SHA-256 |

发布前运行 `bun run release:package` 会在临时沙盒中检出当前 `HEAD` 重新干净构建，并与本地 `dist_dag` 逐文件比对无误后输出 `.build/releases/` 发布包及 SHA-256 摘要。

## 致谢

DaG 早期曾受 [Voyager](https://github.com/voyager-crew/voyager) 启发并由其复刻起步，现已演进为面向 Gemini Web 的独立洁净室架构实现。

## 开源协议

本项目基于 [GNU General Public License v3.0](LICENSE) 分发；打包产物中的运行时第三方依赖许可证声明在构建时自动生成于 `dist_dag/third-party-licenses.md`。
