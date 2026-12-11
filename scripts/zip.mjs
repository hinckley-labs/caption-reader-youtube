// Packages dist/ into release/<name>-<version>.zip for Chrome Web Store upload.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(resolve(root, 'dist/manifest.json'), 'utf8'));
const out = resolve(root, 'release', `caption-reader-for-youtube-${version}.zip`);

mkdirSync(resolve(root, 'release'), { recursive: true });
rmSync(out, { force: true });
execFileSync('zip', ['-r', '-X', out, '.'], { cwd: resolve(root, 'dist'), stdio: 'inherit' });
console.log(`\nCreated ${out}`);
