// One-time import of data exported from the old SQLite database by scripts/export_sqlite.py.
// Admin only. Delete this file and the admin_import routes after the migration is done.
import { db } from './db.ts';

const page = (body: string, status = 200) =>
  new Response(
    `<!DOCTYPE html><meta charset="utf-8"><title>Import</title>
<body style="font-family:sans-serif;max-width:560px;margin:3rem auto;padding:0 1rem">${body}</body>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );

export function importPage(): Response {
  return page(`<h1>Import oude data</h1>
<p>Kies het bestand <code>export.json</code> uit <code>scripts/export_sqlite.py</code>.
Herhaald uitvoeren is veilig: bestaande evenementen worden overgeslagen, profielen en gebruikers bijgewerkt.</p>
<form method="POST" enctype="multipart/form-data">
  <input type="file" name="export" accept="application/json" required>
  <button type="submit">Importeren</button>
</form><p><a href="/admin">Terug naar beheer</a></p>`);
}

interface Export {
  events: Record<string, unknown>[];
  profiles: { person_name: string; photo_filename: string | null }[];
  users: { email: string; name: string; role: string }[];
}

export async function importForm(form: FormData): Promise<Response> {
  const file = form.get('export');
  if (!(file instanceof File)) return page('<p>Geen bestand ontvangen.</p>', 400);
  let data: Export;
  try {
    data = JSON.parse(await file.text()) as Export;
  } catch {
    return page('<p>Dit is geen geldig JSON-bestand.</p>', 400);
  }

  const client = await db.pool.connect();
  const counts = { events: 0, profiles: 0, users: 0 };
  try {
    await client.query('BEGIN');
    for (const e of data.events ?? []) {
      const res = await client.query(
        `INSERT INTO events (id, person_name, date_year, date_month, date_day, title, description,
           photo_filename, submitted_at, approved, is_primores, location_name, location_lat, location_lng, url)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamp, NOW()),$10,$11,$12,$13,$14,$15)
         ON CONFLICT (id) DO NOTHING`,
        [e.id, e.person_name, e.date_year, e.date_month, e.date_day, e.title, e.description,
         e.photo_filename, e.submitted_at, !!e.approved, !!e.is_primores,
         e.location_name, e.location_lat, e.location_lng, e.url],
      );
      counts.events += res.rowCount ?? 0;
    }
    await client.query(
      `SELECT setval(pg_get_serial_sequence('events','id'), GREATEST((SELECT COALESCE(MAX(id),1) FROM events), 1))`,
    );
    for (const p of data.profiles ?? []) {
      await client.query(
        `INSERT INTO profiles (person_name, photo_filename) VALUES ($1,$2)
         ON CONFLICT (person_name) DO UPDATE SET photo_filename = EXCLUDED.photo_filename`,
        [p.person_name, p.photo_filename],
      );
      counts.profiles++;
    }
    for (const u of data.users ?? []) {
      await client.query(
        `INSERT INTO users (email, name, role) VALUES (lower($1),$2,$3)
         ON CONFLICT (lower(email)) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role`,
        [u.email, u.name ?? '', u.role],
      );
      counts.users++;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Import failed:', err);
    return page(`<p>Import mislukt: ${String((err as Error).message).replace(/</g, '&lt;')}</p>`, 500);
  } finally {
    client.release();
  }
  return page(`<h1>Import gelukt</h1><ul>
<li>${counts.events} evenementen toegevoegd</li><li>${counts.profiles} profielen</li><li>${counts.users} gebruikers</li></ul>
<p>Vergeet de foto's niet te uploaden (zie README) en verwijder daarna <code>netlify/lib/import.ts</code>.</p>
<p><a href="/admin">Terug naar beheer</a></p>`);
}
