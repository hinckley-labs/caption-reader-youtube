// Builds the extension into dist/.
// Extension pages (popup, options) are normal Vite multi-page builds.
// Content scripts and the service worker are built separately as single-file
// IIFE bundles, because Chrome content scripts can't be ES modules.
import { build } from 'vite';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const outDir = resolve(root, 'dist');
const watch = process.argv.includes('--watch') ? {} : null;

await build({
  configFile: false,
  root: resolve(root, 'src'),
  publicDir: resolve(root, 'public'),
  base: './',
  build: {
    outDir,
    emptyOutDir: true,
    watch,
    rollupOptions: {
      input: {
        popup: resolve(root, 'src/popup/index.html'),
      },
    },
  },
});

const scripts = {
  'content/page-hook': 'src/content/page-hook.ts',
  'content/content': 'src/content/index.ts',
};

for (const [name, entry] of Object.entries(scripts)) {
  await build({
    configFile: false,
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,
      watch,
      minify: false,
      lib: {
        entry: resolve(root, entry),
        formats: ['iife'],
        name: 'ytcr',
        fileName: () => `${name}.js`,
      },
    },
  });
}
