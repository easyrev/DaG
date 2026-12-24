<p align="center">
  <img src="assets/brand/dag-wordmark.svg" alt="DaG" width="280" />
</p>

<p align="center">
  <strong>Reading controls and export for ChatGPT on Chrome and Firefox, Gemini on Chrome, and Claude on Firefox.</strong>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

## ChatGPT on Chrome and Firefox, and Claude on Firefox

Run `bun install --frozen-lockfile` from the project root, then build and install for your browser.

| Browser | Build | Install |
| :--- | :--- | :--- |
| Chrome 135+ | `bun run build:dag` | Open `chrome://extensions`, enable Developer mode, and use **Load unpacked** to select `dist_dag`. |
| Firefox 140+ | `bun run build:firefox` | Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `dist_firefox/manifest.json`. Repeat after restarting Firefox. |

Open a saved conversation on `chatgpt.com` (including chats in projects or custom GPTs) or a `claude.ai` conversation in Firefox. In Chrome, DaG automatically connects to open ChatGPT tabs on install or reload; in Firefox, reload any tabs open when loading the temporary add-on. Click **DaG** in the toolbar. Use the language menu at the top right to switch the interface for all supported sites in this browser. Each site keeps its reading settings, feature switches, stars, and timestamps separate on this device.

- **Reading** offers Compact, Standard, and Wide presets. Expand **Fine-tune** to adjust text width, body size, heading scale, and line height independently. Changes apply immediately and are saved locally.
- **Question outline** starts enabled. The right-hand rail remembers questions as you browse, in conversation order. Hover to preview or star a question. Click it or use `↑` / `↓` and `Enter` to jump to it. The destination is briefly highlighted.
- **Message timestamps** starts disabled. When enabled, it shows the time supplied by the page, or the send or completion time observed on this device. Hover to see the source. Older messages without a reliable time stay blank.
- **Export conversation** selects all messages initially. Choose individual messages or responses only, then copy Markdown, download Markdown or JSON, download an Agent- and Obsidian-friendly **ZIP bundle** (`conversation.md` with YAML frontmatter + relative links to `attachments/` images), print or save a PDF, or export a full-length PNG. Select a single response to copy it as an image. For conversations loaded in sections, opening export scrolls through earlier messages and restores your reading position. DaG checks for missing messages when the page provides an index or a total. When ChatGPT provides no total, check the first and last messages before exporting. Use the site’s own export for separate Canvas or Artifact documents.
  On Chrome, Gemini and ChatGPT ZIP exports also include downloadable uploads and generated files from selected messages. Unavailable files are marked in the Markdown. Reload the conversation if Gemini has not loaded the attachment history.
- **ChatGPT only** — In [Archived chats](https://chatgpt.com/settings/archived-chats), use **DaG · Batch delete** beside search. Select loaded chats individually or all at once, then review and confirm. Only ordinary chats with a native Delete button are eligible. Deletion is permanent. DaG keeps the native file deletion setting, which may be checked by default. Linked scheduled tasks may pause. Stop prevents further deletions and cannot undo submitted ones.

## Gemini on Chrome

### Reading & Long-Chat Navigation
- **Live Typography Controls**: Switch between **Compact**, **Standard** (`830px`), and **Wide** reading presets from the toolbar popup, or expand **Fine-tune** to adjust content width, body font size, line height, and heading scale in real time.
- **Question Outline**: Navigate long threads from the right-hand marker rail—hover to preview prompts, click or use `↑` / `↓` + `Enter` to jump, and pin key turns per chat.
- **LaTeX & Mermaid**: Click rendered formulas to copy clean `$...$` / `$$...$$` LaTeX source, and render `mermaid` code blocks inline with a one-click source toggle.

### Folder Workspace
- **Native-Peer Sidebar**: Group conversations into nested folders directly above Gemini's `All` list. Drag to reorder sibling folders, collapse sections independently, and automatically declutter filed chats from `All`.
- **Direct Filing**: Start a brand-new conversation inside any folder (**Start a chat here**—automatically filed once the first prompt is sent), drag existing sidebar links into folders, hover truncated titles for full tooltips, or batch-delete selected chats via Gemini's native deletion controls.

### Crash-Safe Drafts & Session Utilities
- **Drafts** save text and cursor position locally per account and conversation. New chats in separate tabs have independent drafts. You can start typing the next message while Gemini processes the first. If a send is unconfirmed, choose **View copy** or **Folder actions → Recover unconfirmed messages** to copy the text or put it back into an empty input. Check the chat before resending.
- **Preferred Model Memory**: Remember your active Gemini model per account and auto-select it in new chats without overriding manual switches.
- **Timestamps, Quota & Notifications**: Display server turn timestamps or locally observed send/completion times, refresh official account usage limits on demand in a background tab, and receive optional Chrome notifications when background replies finish.

### Multi-Format Export
- **Selective Thread Export**: Pick any subset of turns to export as **Markdown**, **ZIP (Markdown + image attachments)** for Agents & Obsidian (`conversation.md` + `attachments/`), **JSON**, **PDF** (via Chrome print layout), or a **full-length PNG**, or select a single response to **Copy as image**.
- **Canvas & Deep Research**: Copy open Canvas documents directly as Markdown, or export Deep Research reports either clean or with inline source links.

## Chrome installation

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
- **Site permissions**: Both builds read conversations from the current page on `chatgpt.com`. The Chrome build also accesses Gemini and requests notifications on demand. The Firefox build also accesses Claude. PDF and PNG rendering runs in extension pages on your device. See the [Chrome manifest](manifest.dag.json) and [Firefox manifest](manifest.firefox.ts).
- **Shadow-DOM Isolation**: Every injected sidebar, outline, dialog, and quota widget renders inside an isolated Shadow root with `adoptedStyleSheets`.

## Development

| Command | Purpose |
| :--- | :--- |
| `bun run dev:dag` | Watch source files and rebuild `dist_dag` incrementally |
| `bun run test` | Run the Vitest unit and workflow integration suite |
| `bun run typecheck` | Run strict TypeScript type checking (`tsc --noEmit`) |
| `bun run lint:check` | Lint source and test files with `oxlint` |
| `bun run format:check` | Verify code formatting with `oxfmt` |
| `bun run release:package` | Verify deterministic build parity against `HEAD` and emit Chrome & Firefox ZIPs with SHA-256 checksums |

`bun run release:package` packages `dist_dag` and `dist_firefox` into `.build/releases/` only after diffing every archived file against a clean build of the current Git commit and printing their SHA-256 checksums.

## Acknowledgments

DaG began as an early fork inspired by [Voyager](https://github.com/voyager-crew/voyager) and has since evolved into an independent local-first extension project.

## License

Distributed under the [GNU General Public License v3.0](LICENSE). Notices for bundled runtime dependencies are generated automatically in `dist_dag/third-party-licenses.md` during production builds.
