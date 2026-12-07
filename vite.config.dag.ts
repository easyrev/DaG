import { crx, type ManifestV3Export } from '@crxjs/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import manifest from './manifest.dag.json';
export default defineConfig({
  publicDir: 'public',
  plugins: [
    react(),
    tailwindcss(),
    crx({ manifest: manifest as ManifestV3Export }),
    {
      name: 'dag-license-notices',
      apply: 'build',
      async generateBundle() {
        for (const fileName of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
          this.emitFile({
            type: 'asset',
            fileName,
            source: await this.fs.readFile(fileName),
          });
        }
      },
    },
  ],
  build: {
    outDir: 'dist_dag',
    license: { fileName: 'third-party-licenses.md' },
    target: 'chrome135',
    modulePreload: false,
    rolldownOptions: {
      input: { output: 'src/pages/dag/output.html', image: 'src/pages/dag/image.html' },
      output: {
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
