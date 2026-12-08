<p align="center">
  <img src="assets/brand/dag-wordmark.svg" alt="DaG" width="280" />
</p>

<p align="center">
  <strong>Local-first reading typography, folder workspace, crash-safe drafts, and lossless export for Gemini Web.</strong>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

DaG is a lightweight Chrome Manifest V3 extension built exclusively for `gemini.google.com`. It brings structured folder organization, long-conversation navigation, live reading typography controls, and multi-format export directly into the Gemini interface without external servers, accounts, or host-style pollution.

## Highlights

### Reading & Long-Chat Navigation
- **Live Typography Controls**: Switch between **Compact**, **Standard** (`830px`), and **Wide** reading presets from the toolbar popup, or expand **Fine-tune** to adjust content width, body font size, line height, and heading scale in real time.
- **Question Outline**: Navigate long threads from the right-hand marker rail—hover to preview prompts, click or use `↑` / `↓` + `Enter` to jump, and pin key turns per chat.
- **LaTeX & Mermaid**: Click rendered formulas to copy clean `$...$` / `$$...$$` LaTeX source, and render `mermaid` code blocks inline with a one-click source toggle.

### Folder Workspace
- **Native-Peer Sidebar**: Group conversations into nested folders directly above Gemini's `All` list. Drag to reorder sibling folders, collapse sections independently, and automatically declutter filed chats from `All`.
- **Direct Filing**: Start a brand-new conversation inside any folder (**Start a chat here**—automatically filed once the first prompt is sent), drag existing sidebar links into folders, hover truncated titles for full tooltips, or batch-delete selected chats via Gemini's native deletion controls.

### Crash-Safe Drafts & Session Utilities
- **Per-Tab & Per-Account Drafts**: Unsent prompts and cursor positions are saved locally by account and conversation. Sending in a new chat automatically rotates the tab's draft slot while keeping an unconfirmed-message recovery bin under **Folder actions**.
- **Preferred Model Memory**: Remember your active Gemini model per account and auto-select it in new chats without overriding manual switches.
- **Timestamps, Quota & Notifications**: Display server turn timestamps or locally observed send/completion times, refresh official account usage limits on demand in a background tab, and receive optional Chrome notifications when background replies finish.

### Multi-Format Export
- **Selective Thread Export**: Pick any subset of turns to export as **Markdown**, **JSON**, **PDF** (via Chrome print layout), or a **full-length PNG**, or select a single response to **Copy as image**.
- **Canvas & Deep Research**: Copy open Canvas documents directly as Markdown, or export Deep Research reports either clean or with inline source links.

## Installation

Requires desktop **Chrome 135+** (or Chromium equivalent). Use the language selector in the top-right corner of the DaG popup to switch between **Auto**, **English**, and **简体中文**.

### Option 1: From Releases (Recommended)
1. Download the latest `DaG-*-chrome.zip` archive from [Releases](https://github.com/easyrev/DaG/releases) and extract it to a permanent local folder.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the extracted folder.
3. To update later, overwrite the files in that same folder and click **Reload** on DaG in `chrome://extensions` so your local storage stays intact.

### Option 2: Build from Source
Requires [Bun](https://bun.sh/).

```sh
git clone https://github.com/easyrev/DaG.git
cd DaG
bun install --frozen-lockfile
bun run build:dag
```

Load the generated `dist_dag` directory as an unpacked extension in `chrome://extensions`.

<details>
<summary><strong>Backup & Folder Migration</strong></summary>

- Export or merge JSON folder backups anytime via **Folder actions → Export / Import folder backup** in the Gemini sidebar.
- DaG natively exports `dag.folders.v1` JSON archives and remains backward-compatible with legacy Gemini folder backup JSON files. Existing folder assignments take priority during merges, and deleting a folder in DaG never deletes the underlying chats in Gemini.

</details>

## Privacy & Architecture

- **100% On-Device State**: Folders, drafts, model preferences, and timestamps stay strictly on your machine—authoritative state lives in Chrome's local/session extension storage (`chrome.storage`), with a same-origin `localStorage` mirror on `gemini.google.com` solely for folder crash/reinstall recovery. No telemetry, cloud sync, or external network endpoints exist.
- **Minimal Permissions**: Host access is scoped strictly to `https://gemini.google.com/*` (see [`manifest.dag.json`](manifest.dag.json)); system notifications are an optional permission requested only when toggled on.
- **Shadow-DOM Isolation**: Every injected sidebar, outline, dialog, and quota widget renders inside an isolated Shadow root with `adoptedStyleSheets`.

## Development

| Command | Purpose |
| :--- | :--- |
| `bun run dev:dag` | Watch source files and rebuild `dist_dag` incrementally |
| `bun run test` | Run the Vitest unit and workflow integration suite |
| `bun run typecheck` | Run strict TypeScript type checking (`tsc --noEmit`) |
| `bun run lint:check` | Lint source and test files with `oxlint` |
| `bun run format:check` | Verify code formatting with `oxfmt` |
| `bun run release:package` | Verify deterministic build parity against `HEAD` and emit a ZIP with its SHA-256 checksum |

`bun run release:package` packages `dist_dag` into `.build/releases/` only after diffing every archived file against a clean build of the current Git commit and printing the SHA-256 checksum.

## Acknowledgments

DaG began as an early fork inspired by [Voyager](https://github.com/voyager-crew/voyager) and has since evolved into an independent, clean-room local-first architecture built specifically for Gemini Web.

## License

Distributed under the [GNU General Public License v3.0](LICENSE). Notices for bundled runtime dependencies are generated automatically in `dist_dag/third-party-licenses.md` during production builds.
