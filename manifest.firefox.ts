import { defineManifest } from '@crxjs/vite-plugin';
import dag from './manifest.dag.json' with { type: 'json' };

const claude = 'https://claude.ai/*';
const chatgpt = 'https://chatgpt.com/*';

export default defineManifest({
  manifest_version: 3,
  name: 'DaG for Claude & ChatGPT',
  version: dag.version,
  default_locale: 'en',
  description: '__MSG_firefoxDescription__',
  icons: dag.icons,
  permissions: ['storage'],
  host_permissions: [claude, chatgpt],
  action: { default_icon: dag.icons, default_popup: 'src/pages/firefox/index.html' },
  background: { scripts: ['src/pages/firefox/export-background.ts'], type: 'module' },
  // Load across each origin to handle in-page navigation from a new chat.
  content_scripts: [
    { matches: [claude], js: ['src/pages/claude/content.ts'], run_at: 'document_idle' },
    { matches: [chatgpt], js: ['src/pages/chatgpt/content.ts'], run_at: 'document_idle' },
  ],
  browser_specific_settings: {
    gecko: {
      id: 'dag-claude@easyrev.github.io',
      strict_min_version: '140.0',
      data_collection_permissions: { required: ['none'] },
    },
  },
});
