// Renders assets/icon.svg to public/icons/icon{16,32,48,128}.png (macOS: uses Chrome + sips).
// Run with `npm run icons` after editing the SVG.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const work = mkdtempSync(join(tmpdir(), 'icons-'));

function render(svgFile) {
  const svg = readFileSync(resolve(root, svgFile), 'utf8');
  const html = join(work, 'icon.html');
  writeFileSync(html, `<style>html,body{margin:0;background:transparent}svg{display:block;width:512px;height:512px}</style>${svg}`);
  const png = join(work, `${svgFile.replace(/\W/g, '_')}.png`);
  execFileSync(chrome, [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--default-background-color=00000000',
    '--window-size=512,512',
    `--screenshot=${png}`,
    `file://${html}`,
  ], { stdio: 'ignore' });
  return png;
}

const icon = render('assets/icon.svg');

for (const [size, source] of [[16, icon], [32, icon], [48, icon], [128, icon]]) {
  const out = resolve(root, `public/icons/icon${size}.png`);
  execFileSync('sips', ['-z', String(size), String(size), source, '--out', out], { stdio: 'ignore' });
  console.log(`wrote ${out}`);
}
