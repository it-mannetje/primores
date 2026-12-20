// Uploads the old photos to the site's "photos" Blobs store using the Netlify CLI.
//   node scripts/upload-photos.mjs <uploads-dir> [legacy-export/photos.txt]
// Run from the project folder after `netlify link`. Uploads to the PRODUCTION store.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const [dir, list = 'legacy-export/photos.txt'] = process.argv.slice(2);
if (!dir) {
  console.error('Usage: node scripts/upload-photos.mjs <uploads-dir> [photos.txt]');
  process.exit(1);
}
const names = readFileSync(list, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
let ok = 0, missing = 0, failed = 0;
for (const name of names) {
  const file = join(dir, name);
  if (!existsSync(file)) { console.warn(`missing: ${name}`); missing++; continue; }
  const r = spawnSync('npx', ['netlify', 'blobs:set', 'photos', name, '--input', file, '--force'], { stdio: 'inherit' });
  if (r.status === 0) ok++; else { console.error(`failed: ${name}`); failed++; }
}
console.log(`\nuploaded ${ok}, missing ${missing}, failed ${failed}`);
process.exit(failed ? 1 : 0);
