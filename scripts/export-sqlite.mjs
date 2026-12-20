// Exports the old PythonAnywhere SQLite database to JSON for the one-time import.
//   node scripts/export-sqlite.mjs <path/to/primores.db> [outdir=legacy-export]
// Writes <outdir>/export.json and <outdir>/photos.txt (filenames that must be uploaded to Blobs).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dbPath, outDir = 'legacy-export'] = process.argv.slice(2);
if (!dbPath) {
  console.error('Usage: node scripts/export-sqlite.mjs <primores.db> [outdir]');
  process.exit(1);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const all = (sql) => db.prepare(sql).all();
const hasTable = (name) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

const events = all('SELECT * FROM events ORDER BY id');
const profiles = all('SELECT * FROM profiles');
const users = hasTable('users') ? all('SELECT email, name, role FROM users') : [];

const photos = new Set();
for (const e of events) if (e.photo_filename) photos.add(e.photo_filename);
for (const p of profiles) if (p.photo_filename) photos.add(p.photo_filename);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'export.json'), JSON.stringify({ events, profiles, users }, null, 1));
writeFileSync(join(outDir, 'photos.txt'), [...photos].sort().join('\n') + '\n');
console.log(`${events.length} events, ${profiles.length} profiles, ${users.length} users, ${photos.size} photos -> ${outDir}/`);
