import type { Context } from '@netlify/functions';
import { createHash, randomBytes } from 'node:crypto';
import { memberByName, ROLES, env } from './config.ts';
import { db, normEvents, normUsers, type EventRow, type UserRow } from './db.ts';
import { parseEventForm, type EventFields } from './form.ts';
import { sendMagicLink } from './mail.ts';
import { contentTypeFor, deletePhoto, PhotoError, photoStore, saveEventPhoto, saveProfilePhoto } from './photos.ts';
import { render } from './render.ts';
import { RequestState } from './session.ts';
import { URLS, urlFor } from './urls.ts';

// ── Request context ──────────────────────────────────────────────

interface Rc {
  req: Request;
  url: URL;
  params: Record<string, string>;
  state: RequestState;
  nf: Context;
  endpoint: string;
  user?: UserRow | null;
}

type Level = 'public' | 'login' | 'superuser' | 'admin';
type Handler = (rc: Rc) => Promise<Response>;

const redirect = (to: string) => new Response(null, { status: 303, headers: { Location: to } });
const notFound = (msg = 'Niet gevonden') =>
  new Response(msg, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
const toAdmin = (tab?: string) => redirect(urlFor('admin') + (tab ? `?tab=${tab}` : ''));

async function formOf(rc: Rc): Promise<FormData> {
  try {
    return await rc.req.formData();
  } catch {
    return new FormData();
  }
}

/** One INSERT for every way an event gets created. person === null means a general Primores event. */
async function insertEvent(f: EventFields, person: string | null, photo: string | null, approved: boolean) {
  await db.sql`INSERT INTO events (person_name, date_year, date_month, date_day, title, description,
      photo_filename, approved, is_primores, location_name, location_lat, location_lng, url)
    VALUES (${person}, ${f.date_year}, ${f.date_month}, ${f.date_day}, ${f.title}, ${f.description},
      ${photo}, ${approved}, ${person === null}, ${f.location_name}, ${f.location_lat}, ${f.location_lng}, ${f.url})`;
}

async function currentUser(rc: Rc): Promise<UserRow | null> {
  if (rc.user !== undefined) return rc.user;
  rc.user = null;
  if (rc.state.userId !== null) {
    const rows = await db.sql`SELECT * FROM users WHERE id = ${rc.state.userId}`;
    rc.user = normUsers(rows)[0] ?? null;
    if (!rc.user) rc.state.logout(); // user was deleted
  }
  return rc.user;
}

async function memberPhotos(): Promise<Record<string, string>> {
  const rows = (await db.sql`SELECT person_name, photo_filename FROM profiles`) as {
    person_name: string;
    photo_filename: string | null;
  }[];
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (r.photo_filename) out[r.person_name] = urlFor('uploaded_file', { filename: r.photo_filename });
  }
  return out;
}

async function page(rc: Rc, template: string, ctx: Record<string, unknown> = {}): Promise<Response> {
  const html = render(template, ctx, {
    state: rc.state,
    endpoint: rc.endpoint,
    memberPhotos: await memberPhotos(),
    user: rc.user ?? null,
  });
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

// ── Router ───────────────────────────────────────────────────────

interface Route {
  method: string;
  endpoint: string;
  level: Level;
  regex: RegExp;
  names: string[];
  handler: Handler;
}

const routes: Route[] = [];

function route(method: 'GET' | 'POST', endpoint: string, level: Level, handler: Handler) {
  const names: string[] = [];
  const pattern = URLS[endpoint].replace(/:(\w+)/g, (_, name: string) => {
    names.push(name);
    return name === 'eid' || name === 'uid' ? '(\\d+)' : '([^/]+)';
  });
  routes.push({ method, endpoint, level, regex: new RegExp(`^${pattern}/?$`), names, handler });
}

async function guard(rc: Rc, level: Level): Promise<Response | null> {
  if (level === 'public') return null;
  const user = await currentUser(rc);
  if (!user) return redirect(urlFor('admin_login'));
  const allowed =
    level === 'login' ||
    (level === 'superuser' && (user.role === 'admin' || user.role === 'superuser')) ||
    (level === 'admin' && user.role === 'admin');
  if (!allowed) {
    rc.state.flash('Je hebt geen toegang tot deze functie.', 'error');
    return toAdmin();
  }
  return null;
}

/** Defensive headers on every dynamic response (static files are served by Netlify directly). */
function withSecurityHeaders(res: Response): Response {
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.headers.set(
    'Content-Security-Policy',
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
  );
  return res;
}

/** Same-origin path of the Referer (so a failed upload returns to its form), else the home page. */
function backPath(req: Request, url: URL): string {
  try {
    const ref = new URL(req.headers.get('referer') ?? '');
    if (ref.origin === url.origin) return ref.pathname + ref.search;
  } catch {
    /* no usable referer */
  }
  return '/';
}

export async function handle(req: Request, nf: Context): Promise<Response> {
  return withSecurityHeaders(await handleRequest(req, nf));
}

async function handleRequest(req: Request, nf: Context): Promise<Response> {
  const url = new URL(req.url);
  const state = new RequestState(req, url.protocol === 'https:');
  try {
    const path = decodeURIComponent(url.pathname);
    let pathMatched = false;
    for (const r of routes) {
      const m = r.regex.exec(path);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      const params: Record<string, string> = {};
      r.names.forEach((n, i) => (params[n] = m[i + 1]));
      const rc: Rc = { req, url, params, state, nf, endpoint: r.endpoint };
      const denied = await guard(rc, r.level);
      return state.apply(denied ?? (await r.handler(rc)));
    }
    return state.apply(
      pathMatched ? new Response('Method not allowed', { status: 405 }) : notFound('Pagina niet gevonden'),
    );
  } catch (err) {
    if (err instanceof PhotoError) {
      // Bad upload: tell the visitor and send them back to the page they came from.
      state.flash(err.message, 'error');
      return state.apply(redirect(backPath(req, url)));
    }
    console.error('Unhandled error:', err);
    return state.apply(new Response('Er ging iets mis. Probeer het later opnieuw.', { status: 500 }));
  }
}

// ── Public routes ────────────────────────────────────────────────

route('GET', 'index', 'public', (rc) => page(rc, 'timeline.html'));
route('GET', 'kaart', 'public', (rc) => page(rc, 'kaart.html'));
route('GET', 'inzenden', 'public', (rc) => page(rc, 'inzenden.html'));

route('GET', 'overzicht', 'public', async (rc) => {
  const filter = rc.url.searchParams.get('persoon') ?? 'all';
  let rows;
  if (filter === 'primores') {
    rows = await db.sql`SELECT * FROM events WHERE is_primores
      ORDER BY date_year, COALESCE(date_month,6), COALESCE(date_day,15)`;
  } else if (filter !== 'all') {
    rows = await db.sql`SELECT * FROM events WHERE approved AND NOT is_primores AND person_name = ${filter}
      ORDER BY date_year, COALESCE(date_month,6), COALESCE(date_day,15)`;
  } else {
    rows = await db.sql`SELECT * FROM events WHERE (approved AND NOT is_primores) OR is_primores
      ORDER BY date_year, COALESCE(date_month,6), COALESCE(date_day,15)`;
  }
  return page(rc, 'overzicht.html', { events: normEvents(rows), person_filter: filter });
});

route('GET', 'api_events', 'public', async () => {
  const avatars = await memberPhotos();
  const rows = normEvents(
    await db.sql`SELECT * FROM events WHERE (approved AND NOT is_primores) OR is_primores
      ORDER BY date_year, COALESCE(date_month,0), COALESCE(date_day,0)`,
  );
  const result = rows.map((e) => ({
    id: e.id,
    person_name: e.person_name || 'Primores',
    is_primores: !!e.is_primores,
    date_year: e.date_year,
    date_month: e.date_month,
    date_day: e.date_day,
    title: e.title,
    description: e.description || '',
    photo_url: e.photo_filename ? urlFor('uploaded_file', { filename: e.photo_filename }) : null,
    avatar_url: (e.person_name && avatars[e.person_name]) || null,
    color: (e.person_name && memberByName(e.person_name)?.color) || '#B91C1C',
    location_name: e.location_name,
    location_lat: e.location_lat,
    location_lng: e.location_lng,
    url: e.url,
  }));
  return Response.json(result);
});

const PRIMORES_MEMBER = { name: 'Primores', color: '#B91C1C' };

route('GET', 'submit_primores', 'public', (rc) => page(rc, 'submit.html', { member: PRIMORES_MEMBER }));
route('POST', 'submit_primores', 'public', async (rc) => {
  const form = await formOf(rc);
  const { fields: f, errors } = parseEventForm(form);
  if (errors.length) {
    errors.forEach((e) => rc.state.flash(e, 'error'));
    return page(rc, 'submit.html', { member: PRIMORES_MEMBER });
  }
  const photo = await saveEventPhoto(rc.nf, form.get('photo'));
  await insertEvent(f, null, photo, true);
  rc.state.flash('Primores evenement toegevoegd!');
  return redirect(urlFor('submit_primores'));
});

const submitGet: Handler = async (rc) => {
  const member = memberByName(rc.params.person_name);
  if (!member) return notFound('Persoon niet gevonden');
  return page(rc, 'submit.html', { member });
};

route('GET', 'submit', 'public', submitGet);
route('POST', 'submit', 'public', async (rc) => {
  const member = memberByName(rc.params.person_name);
  if (!member) return notFound('Persoon niet gevonden');
  const form = await formOf(rc);
  const { fields: f, errors } = parseEventForm(form);
  if (errors.length) {
    errors.forEach((e) => rc.state.flash(e, 'error'));
    return page(rc, 'submit.html', { member });
  }
  const photo = await saveEventPhoto(rc.nf, form.get('photo'));
  await insertEvent(f, member.name, photo, false);
  rc.state.flash('Bedankt! Je bijdrage is ontvangen en verschijnt na goedkeuring op de tijdlijn.');
  return redirect(urlFor('submit', { person_name: member.name }));
});

route('GET', 'uploaded_file', 'public', async (rc) => {
  const name = rc.params.filename;
  if (!/^[\w.-]+$/.test(name)) return notFound();
  const data = await photoStore(rc.nf).get(name, { type: 'stream' });
  if (!data) return notFound();
  // Event photos have unique names (immutable); profile photos are overwritten in place.
  const cache = name.startsWith('profile_') ? 'public, max-age=300' : 'public, max-age=31536000, immutable';
  return new Response(data, { headers: { 'Content-Type': contentTypeFor(name), 'Cache-Control': cache } });
});

// ── Login (magic link) ───────────────────────────────────────────

route('GET', 'admin_login', 'public', async (rc) => {
  if (await currentUser(rc)) return toAdmin();
  return page(rc, 'admin_login.html', { sent: false });
});

route('POST', 'admin_login', 'public', async (rc) => {
  const form = await formOf(rc);
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const [user] = email ? normUsers(await db.sql`SELECT * FROM users WHERE lower(email) = ${email}`) : [];
  if (user) {
    await db.sql`DELETE FROM login_tokens WHERE expires_at < NOW()`;
    // Don't send more than one link per minute per user.
    const recent = await db.sql`SELECT 1 FROM login_tokens
      WHERE user_id = ${user.id} AND created_at > NOW() - INTERVAL '60 seconds'`;
    if (recent.length === 0) {
      const token = randomBytes(32).toString('base64url');
      const hash = createHash('sha256').update(token).digest('hex');
      await db.sql`DELETE FROM login_tokens WHERE user_id = ${user.id}`;
      await db.sql`INSERT INTO login_tokens (token_hash, user_id, expires_at)
        VALUES (${hash}, ${user.id}, NOW() + INTERVAL '15 minutes')`;
      const base = env('SITE_URL')?.replace(/\/$/, '') ?? rc.url.origin;
      const sending = sendMagicLink(user.email, base + urlFor('admin_auth', { token }));
      // Respond immediately; the mail is delivered in the background. Besides being faster, this
      // keeps the response time the same for known and unknown addresses.
      if (typeof rc.nf.waitUntil === 'function') rc.nf.waitUntil(sending);
      else await sending;
    }
  }
  // Same response whether or not the address is known (no account enumeration).
  return page(rc, 'admin_login.html', { sent: true, email });
});

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

// Step 1 (GET): show a confirm button. Mail scanners and link previews fetch URLs automatically;
// if a GET logged you in they would use up the one-time token before you click it.
route('GET', 'admin_auth', 'public', async (rc) => {
  const token = rc.params.token;
  const found = await db.sql`SELECT 1 FROM login_tokens WHERE token_hash = ${tokenHash(token)} AND expires_at > NOW()`;
  if (found.length === 0) {
    rc.state.flash('Ongeldige of verlopen inloglink. Vraag een nieuwe aan.', 'error');
    return redirect(urlFor('admin_login'));
  }
  return page(rc, 'admin_confirm.html', { token });
});

// Step 2 (POST): consume the token and log in.
route('POST', 'admin_auth', 'public', async (rc) => {
  // Single atomic consume: a token can be used once.
  const rows = (await db.sql`DELETE FROM login_tokens WHERE token_hash = ${tokenHash(rc.params.token)}
    RETURNING user_id, expires_at > NOW() AS valid`) as { user_id: number; valid: boolean }[];
  const row = rows[0];
  if (!row || !row.valid) {
    rc.state.flash(row ? 'Deze inloglink is verlopen. Vraag een nieuwe aan.' : 'Ongeldige of verlopen inloglink.', 'error');
    return redirect(urlFor('admin_login'));
  }
  rc.state.login(row.user_id);
  return toAdmin();
});

route('GET', 'admin_logout', 'public', async (rc) => {
  rc.state.logout();
  return redirect(urlFor('index'));
});

// ── Admin: dashboard ─────────────────────────────────────────────

route('GET', 'admin', 'login', async (rc) => {
  const user = rc.user!;
  const pending = normEvents(
    await db.sql`SELECT * FROM events WHERE NOT approved AND NOT is_primores ORDER BY submitted_at DESC`,
  );
  const primores = normEvents(
    await db.sql`SELECT * FROM events WHERE is_primores
      ORDER BY date_year, COALESCE(date_month,0), COALESCE(date_day,0)`,
  );
  const approved = normEvents(
    await db.sql`SELECT * FROM events WHERE approved AND NOT is_primores
      ORDER BY person_name, date_year, COALESCE(date_month,0)`,
  );
  const users = user.role === 'admin' ? normUsers(await db.sql`SELECT * FROM users ORDER BY role, name`) : [];
  return page(rc, 'admin.html', {
    pending,
    primores_events: primores,
    approved_events: approved,
    users,
  });
});

// ── Admin: events ────────────────────────────────────────────────

async function removeEvent(rc: Rc, id: number) {
  const rows = (await db.sql`DELETE FROM events WHERE id = ${id} RETURNING photo_filename`) as {
    photo_filename: string | null;
  }[];
  await deletePhoto(rc.nf, rows[0]?.photo_filename);
}

route('POST', 'admin_approve', 'superuser', async (rc) => {
  await db.sql`UPDATE events SET approved = TRUE WHERE id = ${Number(rc.params.eid)}`;
  rc.state.flash('Bijdrage goedgekeurd.');
  return toAdmin();
});

route('POST', 'admin_reject', 'admin', async (rc) => {
  await removeEvent(rc, Number(rc.params.eid));
  rc.state.flash('Bijdrage afgewezen en verwijderd.');
  return toAdmin();
});

route('POST', 'admin_delete', 'admin', async (rc) => {
  await removeEvent(rc, Number(rc.params.eid));
  rc.state.flash('Evenement verwijderd.');
  return toAdmin();
});

async function editEvent(rc: Rc, tab: string, okMessage: string): Promise<Response> {
  const id = Number(rc.params.eid);
  const form = await formOf(rc);
  const { fields: f, errors } = parseEventForm(form);
  if (errors.length) {
    errors.forEach((e) => rc.state.flash(e, 'error'));
    return toAdmin(tab);
  }
  const [old] = (await db.sql`SELECT photo_filename, person_name, is_primores, approved FROM events WHERE id = ${id}`) as {
    photo_filename: string | null;
    person_name: string | null;
    is_primores: boolean;
    approved: boolean;
  }[];
  if (!old) return notFound('Evenement niet gevonden');
  let photo = old.photo_filename;
  const newPhoto = await saveEventPhoto(rc.nf, form.get('photo'));
  if (newPhoto) {
    await deletePhoto(rc.nf, photo);
    photo = newPhoto;
  }
  // Optional re-assignment: 'primores' = general Primores event, or a member name.
  const assignedTo = String(form.get('assigned_to') ?? '').trim();
  let personName = old.person_name;
  let isPrimores = old.is_primores;
  let approved = old.approved;
  if (assignedTo === 'primores' || (tab === 'primores' && !(assignedTo && memberByName(assignedTo)))) {
    personName = null;
    isPrimores = true;
    approved = true;
  } else if (assignedTo && memberByName(assignedTo)) {
    personName = assignedTo;
    isPrimores = false;
    approved = true;
  }
  await db.sql`UPDATE events SET date_year=${f.date_year}, date_month=${f.date_month}, date_day=${f.date_day},
      title=${f.title}, description=${f.description}, photo_filename=${photo},
      location_name=${f.location_name}, location_lat=${f.location_lat}, location_lng=${f.location_lng}, url=${f.url},
      person_name=${personName}, is_primores=${isPrimores}, approved=${approved}
    WHERE id = ${id}`;
  rc.state.flash(okMessage);
  return toAdmin(tab);
}

route('POST', 'admin_edit_approved', 'superuser', (rc) => editEvent(rc, 'approved', 'Bijdrage bijgewerkt.'));
route('POST', 'admin_edit_primores', 'superuser', (rc) => editEvent(rc, 'primores', 'Evenement bijgewerkt.'));

route('POST', 'admin_add_primores', 'superuser', async (rc) => {
  const form = await formOf(rc);
  const { fields: f, errors } = parseEventForm(form);
  if (errors.length) {
    errors.forEach((e) => rc.state.flash(e, 'error'));
    return toAdmin('primores');
  }
  const photo = await saveEventPhoto(rc.nf, form.get('photo'));
  await insertEvent(f, null, photo, true);
  rc.state.flash('Evenement toegevoegd.');
  return toAdmin('primores');
});

// ── Admin: profile photos ────────────────────────────────────────

route('POST', 'admin_upload_profile', 'superuser', async (rc) => {
  const name = rc.params.person_name;
  if (!memberByName(name)) return notFound('Persoon niet gevonden');
  const form = await formOf(rc);
  const filename = await saveProfilePhoto(rc.nf, name, form.get('photo'));
  if (filename) {
    const [old] = (await db.sql`SELECT photo_filename FROM profiles WHERE person_name = ${name}`) as {
      photo_filename: string | null;
    }[];
    if (old?.photo_filename && old.photo_filename !== filename) await deletePhoto(rc.nf, old.photo_filename);
    await db.sql`INSERT INTO profiles (person_name, photo_filename) VALUES (${name}, ${filename})
      ON CONFLICT (person_name) DO UPDATE SET photo_filename = EXCLUDED.photo_filename`;
    rc.state.flash(`Profielfoto voor ${name} bijgewerkt.`);
  }
  return toAdmin('profiles');
});

route('POST', 'admin_delete_profile', 'admin', async (rc) => {
  const name = rc.params.person_name;
  const rows = (await db.sql`DELETE FROM profiles WHERE person_name = ${name} RETURNING photo_filename`) as {
    photo_filename: string | null;
  }[];
  await deletePhoto(rc.nf, rows[0]?.photo_filename);
  rc.state.flash(`Profielfoto voor ${name} verwijderd.`);
  return toAdmin('profiles');
});

// ── Admin: users ─────────────────────────────────────────────────

const roleOf = (v: FormDataEntryValue | null) => (ROLES as string[]).includes(String(v)) ? String(v) : 'user';

route('POST', 'admin_users_add', 'admin', async (rc) => {
  const form = await formOf(rc);
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const name = String(form.get('name') ?? '').trim().slice(0, 100);
  const role = roleOf(form.get('role'));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    rc.state.flash('Voer een geldig e-mailadres in.', 'error');
    return toAdmin('users');
  }
  const added = await db.sql`INSERT INTO users (email, name, role) VALUES (${email}, ${name}, ${role})
    ON CONFLICT (lower(email)) DO NOTHING RETURNING id`;
  if (added.length) rc.state.flash(`Gebruiker ${email} toegevoegd.`);
  else rc.state.flash('Dit e-mailadres is al in gebruik.', 'error');
  return toAdmin('users');
});

route('POST', 'admin_users_edit', 'admin', async (rc) => {
  const uid = Number(rc.params.uid);
  const form = await formOf(rc);
  const name = String(form.get('name') ?? '').trim().slice(0, 100);
  const role = roleOf(form.get('role'));
  if (role !== 'admin') {
    const [cur] = (await db.sql`SELECT role FROM users WHERE id = ${uid}`) as { role: string }[];
    const [{ n }] = (await db.sql`SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin'`) as { n: number }[];
    if (cur?.role === 'admin' && n <= 1) {
      rc.state.flash('Er moet altijd minimaal één beheerder zijn.', 'error');
      return toAdmin('users');
    }
  }
  await db.sql`UPDATE users SET name = ${name}, role = ${role} WHERE id = ${uid}`;
  rc.state.flash('Gebruiker bijgewerkt.');
  return toAdmin('users');
});

route('POST', 'admin_users_delete', 'admin', async (rc) => {
  const uid = Number(rc.params.uid);
  if (uid === rc.state.userId) {
    rc.state.flash('Je kunt jezelf niet verwijderen.', 'error');
    return toAdmin('users');
  }
  await db.sql`DELETE FROM users WHERE id = ${uid}`;
  rc.state.flash('Gebruiker verwijderd.');
  return toAdmin('users');
});

