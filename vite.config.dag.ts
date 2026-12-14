import { crx, type ManifestV3Export } from '@crxjs/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import manifest from './manifest.dag.json' with { type: 'json' };
import firefoxManifest from './manifest.firefox.ts';

export default defineConfig(({ mode }) => {
  const firefox = mode === 'firefox';
  return {
    publicDir: 'public',
    plugins: [
      react(),
      tailwindcss(),
      crx({
        manifest: firefox ? firefoxManifest : (manifest as ManifestV3Export),
        browser: firefox ? 'firefox' : 'chrome',
      }),
      {
        name: 'dag-license-asset',
        apply: 'build',
        async generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'LICENSE',
            source: await this.fs.readFile('LICENSE'),
          });
        },
      },
    ],
    build: {
      outDir: firefox ? 'dist_firefox' : 'dist_dag',
      license: { fileName: 'third-party-licenses.md' },
      target: firefox ? 'firefox140' : 'chrome135',
      modulePreload: false,
      rolldownOptions: {
        input: firefox
          ? ['src/pages/dag/output.html']
          : { output: 'src/pages/dag/output.html', image: 'src/pages/dag/image.html' },
        output: {
          assetFileNames: 'assets/[name][extname]',
        },
      },
    },
  };
});
