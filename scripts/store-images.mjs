// Renders the Chrome Web Store images in store/src/*.html to store/images/ (macOS: Chrome + sips).
// The designs embed the real transcript panel and popup from dist/ (run `npm run build` first):
// store/src/demo.html is served at /watch and runs the built content script on sample captions.
//
//   npm run store-images            (all images)
//   npm run store-images -- hero    (just the ones whose name contains "hero")
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

// Async, so the preview server below keeps answering Chrome while it renders.
const run = promisify(execFile);

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const IMAGES = [
  { name: 'screenshot-1-hero', width: 1280, height: 800 },
  { name: 'screenshot-2-search', width: 1280, height: 800 },
  { name: 'screenshot-3-reader', width: 1280, height: 800 },
  { name: 'screenshot-4-export', width: 1280, height: 800 },
  { name: 'screenshot-5-privacy', width: 1280, height: 800 },
  { name: 'promo-small-440x280', width: 440, height: 280 },
  { name: 'promo-marquee-1400x560', width: 1400, height: 560 },
];

/** Stands in for the chrome.* APIs so the popup renders outside the extension. */
const POPUP_STUB = `<script>
window.chrome = {
  tabs: { query: async () => [{ id: 1 }], sendMessage: async () => ({ state: 'ready', words: 3412 }) },
  storage: { sync: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {} } },
};
</script>`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

if (!existsSync(join(dist, 'manifest.json'))) {
  console.error('dist/ is missing; run `npm run build` first.');
  process.exit(1);
}

const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/watch') path = '/store/src/demo.html';
  const base = path.startsWith('/store/') ? root : dist;
  let file = join(base, path);
  if (!file.startsWith(base)) return res.writeHead(403).end();
  if (path.endsWith('/')) file = join(file, 'index.html');
  if (!existsSync(file)) return res.writeHead(404).end();
  let body = readFileSync(file);
  if (file.startsWith(join(dist, 'popup'))) body = body.toString().replace('<head>', `<head>${POPUP_STUB}`);
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const { port } = server.address();

const only = process.argv[2];
for (const { name, width, height } of IMAGES.filter((image) => !only || image.name.includes(only))) {
  const png = resolve(root, `store/images/${name}.png`);
  const jpg = png.replace(/\.png$/, '.jpg');
  await run(chrome, [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--blink-settings=preferredColorScheme=1',
    '--virtual-time-budget=4000',
    `--window-size=${width},${height}`,
    `--screenshot=${png}`,
    `http://127.0.0.1:${port}/store/src/${name}.html`,
  ]);
  // Chrome's screenshot is a PNG; the store wants images without transparency, so save as JPEG.
  await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', png, '--out', jpg]);
  rmSync(png);
  console.log(`wrote store/images/${name}.jpg`);
}
server.close();
