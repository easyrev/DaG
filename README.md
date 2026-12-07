<h1 align="center">
  <img src="assets/brand/dag-wordmark.svg" alt="DaG" width="300" />
</h1>

English | [简体中文](README.zh-CN.md)

DaG is a Chrome extension for reading and organizing Gemini chats. Group chats into folders in the Gemini sidebar, jump between questions in long conversations, and export selected messages. Use the language menu in the top-right corner of the toolbar popup to choose **Auto**, **English**, or **简体中文**. **Auto** follows Chrome and uses English for other browser languages.

## Install from source

You need desktop Chrome 135 or later and [Bun](https://bun.sh/).

1. Clone or download this repository. From its root, run:

   ```sh
   bun install --frozen-lockfile
   bun run build:dag
   ```

2. Open `chrome://extensions`, turn on **Developer mode**, select **Load unpacked**, and choose the generated `dist_dag` folder.
3. Open Gemini. Use **Folders** in the sidebar to organize chats, or open DaG from the Chrome toolbar to change reading settings.

To update, rebuild in the same directory and click **Reload** on the existing extension in `chrome://extensions`. This keeps your local data and reconnects open Gemini tabs where DaG has site access.

## Using DaG

- **Organize chats.** Use a folder’s menu to add existing chats or start a new one there. DaG files the new chat after you send the first message. Hover a truncated title in the folder list to read the full title beside the sidebar. Removing a folder keeps its chats in Gemini. **Delete multiple chats** uses Gemini’s own deletion controls and permanently deletes the selected chats.
- **Import folders.** DaG reads existing folders for the current account. To migrate from a separate Voyager installation, export its Gemini folder JSON, then choose **Folder actions → Import folder backup** in DaG.
- **Read long conversations.** Hover over a marker on the right to preview a question, or click to jump to it. With a marker focused, use the arrow keys to browse and Enter to jump. Switch between **Compact**, **Standard** (830px), and **Wide** reading presets or expand **Fine-tune** in the toolbar popup, and toggle individual features (usage widget, question outline, message timestamps, formula click-to-copy, Mermaid diagrams, and reply notifications).
- **Resume your work.** Drafts are stored on this device by account and chat. Remember the current model to reuse it in new chats on that account. You can still choose a different model manually.
- **Export or copy.** Choose messages in **Export content** to save Markdown, JSON, PDF, or a full-length PNG. PDF uses Chrome’s print dialog. Select a single Gemini response to copy it as an image. You can also copy a Canvas document as Markdown or export a Deep Research report with or without sources. Mermaid diagrams that Pele cannot render retain their source.
- **Check times and limits.** Enable message times to see timestamps supplied by Gemini or recorded on this device. Hover over a time to see its source. **Refresh usage** briefly opens the current account’s official Gemini usage page in a background tab, reads the limits, and closes it. The widget shows the most recent reading until refreshed.
- **Get notified.** Turn on completion notifications in the toolbar popup to hear from Chrome when a background response finishes.

## Development

`bun run dev:dag` watches the source and rebuilds `dist_dag`. Reload the extension in Chrome to pick up a build. Run `bun run test` for the test suite, `bun run typecheck` for TypeScript, and `bun run lint:check` for linting. See the [manifest](manifest.dag.json) for permissions and supported sites.

Before publishing, test the local `dist_dag` in Chrome and commit the release source. Run `bun run release:package`. It packages that same directory and compares every archived file with a fresh build of the commit. Tag the verified commit and upload the resulting ZIP from `.build/releases/`. Check the uploaded asset’s SHA-256 against the digest printed by the command.

## License

DaG is distributed under the [GNU General Public License v3.0](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md) for adapted Voyager code and bundled dependencies.
