import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));

// The demo is a page of its own. `src/main.tsx` never imports it, so none of
// it can reach the real bundle.
export default defineConfig({
  root: path('./src/demo'),
  // A new picture needs a new file name. Chrome compares only the names when it
  // looks for a new icon for an installed app.
  publicDir: path('./src/demo/public'),
  // Relative addresses, so the page works in any folder of a static host.
  base: './',
  plugins: [react()],
  build: {
    outDir: path('./dist-demo'),
    emptyOutDir: true,
    // One folder, because the manifest finds its icons next to itself.
    assetsDir: '',
  },
});
