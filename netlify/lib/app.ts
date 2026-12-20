import { purgeCache, type Context } from '@netlify/functions';
import { createHash, randomBytes } from 'node:crypto';
import { ACTION_LABELS, dateText, diffFields, FIELD_LABELS, type Changes } from './audit.ts';
import { writeAudit } from './audit-log.ts';
import { memberByName, ROLES, env } from './config.ts';
import { db, normEvents, normUsers, type EventRow, type UserRow } from './db.ts';
import { decadesOf, escapeLike, parseOverviewFilters } from './filters.ts';
import { parseEventForm, type EventFields } from './form.ts';
import { pickHighlights, todayInAmsterdam, type HighlightEvent } from './highlights.ts';
import { sendMagicLink } from './mail.ts';
import {
  contentTypeFor,
  deletePhoto,
  MAX_PHOTOS_PER_EVENT,
  PhotoError,
  photoStore,
  saveEventPhotos,
  saveProfilePhoto,
} from './photos.ts';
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

type HighlightRow = HighlightEvent;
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

// ── Audit log, cache invalidation, event photos ─────────────────

/** Records an action by the current user (or 'bezoeker' for public submissions). */
function audit(rc: Rc, action: string, entity: 'event' | 'profile' | 'user', entityId: number | null, summary: string, details?: unknown) {
  return writeAudit({
    userId: rc.user?.id ?? null,
    actor: rc.user?.email ?? 'bezoeker',
    action,
    entity,
    entityId,
    summary,
    details,
  });
}

/** /api/events is cached on Netlify's CDN; call this after anything that changes what it returns. */
async function invalidateEvents() {
  try {
    await purgeCache({ tags: ['events'] });
  } catch (err) {
    console.error('Cache purge failed (the cache expires by itself within 5 minutes):', err);
  }
}

/** Extra photos (everything except the cover) grouped by event id. */
async function extraPhotos(where: 'visible' | 'all' | number): Promise<Record<number, string[]>> {
  const rows = (
    where === 'all'
      ? await db.sql`SELECT event_id, filename FROM event_photos ORDER BY event_id, position, id`
      : typeof where === 'number'
        ? await db.sql`SELECT event_id, filename FROM event_photos WHERE event_id = ${where} ORDER BY position, id`
        : await db.sql`SELECT p.event_id, p.filename FROM event_photos p JOIN events e ON e.id = p.event_id
            WHERE (e.approved AND NOT e.is_primores) OR e.is_primores ORDER BY p.event_id, p.position, p.id`
  ) as { event_id: number; filename: string }[];
  const out: Record<number, string[]> = {};
  for (const r of rows) (out[r.event_id] ??= []).push(r.filename);
  return out;
}

/** Inserts a new event. The first photo becomes the cover, the rest go to event_photos. */
async function insertEvent(f: EventFields, person: string | null, photos: string[], approved: boolean): Promise<number> {
  const [cover = null, ...extras] = photos;
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `INSERT INTO events (person_name, date_year, date_month, date_day, title, description,
          photo_filename, approved, is_primores, location_name, location_lat, location_lng, url)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [person, f.date_year, f.date_month, f.date_day, f.title, f.description, cover, approved, person === null,
       f.location_name, f.location_lat, f.location_lng, f.url],
    );
    const id = res.rows[0].id as number;
    for (const [i, filename] of extras.entries()) {
      await client.query('INSERT INTO event_photos (event_id, filename, position) VALUES ($1,$2,$3)', [id, filename, i + 1]);
    }
    await client.query('COMMIT');
    return id;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Saves the uploaded photos, inserts the event, and removes the photos again if the insert fails. */
async function createEvent(rc: Rc, f: EventFields, person: string | null, files: FormDataEntryValue[], approved: boolean) {
  const photos = await saveEventPhotos(rc.nf, files);
  try {
    return { id: await insertEvent(f, person, photos, approved), photos };
  } catch (err) {
    await Promise.all(photos.map((p) => deletePhoto(rc.nf, p)));
    throw err;
  }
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

route('GET', 'index', 'public', async (rc) => {
  const rows = (await db.sql`SELECT id, person_name, date_year, date_month, date_day, title, photo_filename
    FROM events WHERE (approved AND NOT is_primores) OR is_primores`) as HighlightRow[];
  const today = todayInAmsterdam();
  const picked = pickHighlights(rows, today);
  const decorate = (list: typeof picked.onThisDay) =>
    list.map(({ event: e, yearsAgo }) => ({
      id: e.id,
      title: e.title,
      year: e.date_year,
      years_ago: yearsAgo,
      person: e.person_name ?? 'Primores',
      color: (e.person_name && memberByName(e.person_name)?.color) || '#B91C1C',
      photo_url: e.photo_filename ? urlFor('uploaded_file', { filename: e.photo_filename }) : null,
    }));
  const highlights = {
    today,
    on_this_day: decorate(picked.onThisDay),
    this_month: decorate(picked.thisMonth),
    anniversaries: decorate(picked.anniversaries),
  };
  return page(rc, 'timeline.html', { highlights });
});
route('GET', 'kaart', 'public', (rc) => page(rc, 'kaart.html'));
route('GET', 'inzenden', 'public', (rc) => page(rc, 'inzenden.html'));

route('GET', 'overzicht', 'public', async (rc) => {
  const flt = parseOverviewFilters(rc.url.searchParams);
  const pattern = flt.q ? `%${escapeLike(flt.q)}%` : null;
  const decadeEnd = flt.decade !== null ? flt.decade + 10 : null;
  // Optional filters are passed as NULL when unset, so one query covers every combination.
  const filtered = await db.sql`SELECT * FROM events
    WHERE ((${flt.persoon}::text = 'all' AND ((approved AND NOT is_primores) OR is_primores))
        OR (${flt.persoon}::text = 'primores' AND is_primores)
        OR (${flt.persoon}::text NOT IN ('all', 'primores') AND approved AND NOT is_primores AND person_name = ${flt.persoon}::text))
      AND (${pattern}::text IS NULL OR title ILIKE ${pattern}::text OR description ILIKE ${pattern}::text
           OR location_name ILIKE ${pattern}::text OR person_name ILIKE ${pattern}::text)
      AND (${flt.year}::int IS NULL OR date_year = ${flt.year}::int)
      AND (${flt.decade}::int IS NULL OR (date_year >= ${flt.decade}::int AND date_year < ${decadeEnd}::int))
    ORDER BY date_year, COALESCE(date_month,6), COALESCE(date_day,15), id`;
  const yearRows = (await db.sql`SELECT DISTINCT date_year FROM events
    WHERE (approved AND NOT is_primores) OR is_primores ORDER BY date_year`) as { date_year: number }[];
  const years = yearRows.map((r) => r.date_year);
  return page(rc, 'overzicht.html', {
    events: normEvents(filtered),
    person_filter: flt.persoon,
    q: flt.q,
    decade: flt.decade ?? '',
    year: flt.year ?? '',
    years,
    decades: decadesOf(years),
    filtering: !!(flt.q || flt.year !== null || flt.decade !== null),
  });
});

// ── Photo gallery (all photos of approved events, per member) ────

route('GET', 'galerij', 'public', async (rc) => {
  const raw = rc.url.searchParams.get('persoon') ?? 'all';
  const persoon = raw === 'all' || raw === 'primores' || memberByName(raw) ? raw : 'all';
  const rows = (await db.sql`
    SELECT * FROM (
      SELECT id AS event_id, title, person_name, is_primores, date_year, date_month, date_day,
             photo_filename AS filename, 0 AS pos, 0 AS photo_id
        FROM events WHERE photo_filename IS NOT NULL AND ((approved AND NOT is_primores) OR is_primores)
      UNION ALL
      SELECT e.id, e.title, e.person_name, e.is_primores, e.date_year, e.date_month, e.date_day,
             p.filename, p.position, p.id
        FROM event_photos p JOIN events e ON e.id = p.event_id
       WHERE (e.approved AND NOT e.is_primores) OR e.is_primores
    ) all_photos
    WHERE ${persoon}::text = 'all'
       OR (${persoon}::text = 'primores' AND is_primores)
       OR (${persoon}::text NOT IN ('all', 'primores') AND NOT is_primores AND person_name = ${persoon}::text)
    ORDER BY date_year DESC, COALESCE(date_month,0) DESC, event_id DESC, pos, photo_id`) as {
    event_id: number; title: string; person_name: string | null; is_primores: boolean;
    date_year: number; filename: string;
  }[];
  const photos = rows.map((r) => ({
    event_id: r.event_id,
    title: r.title,
    person: r.person_name ?? 'Primores',
    year: r.date_year,
    url: urlFor('uploaded_file', { filename: r.filename }),
  }));
  return page(rc, 'galerij.html', { photos, person_filter: persoon });
});

route('GET', 'api_events', 'public', async () => {
  const avatars = await memberPhotos();
  const extras = await extraPhotos('visible');
  const rows = normEvents(
    await db.sql`SELECT * FROM events WHERE (approved AND NOT is_primores) OR is_primores
      ORDER BY date_year, COALESCE(date_month,0), COALESCE(date_day,0)`,
  );
  const result = rows.map((e) => {
    const photos = [e.photo_filename, ...(extras[e.id] ?? [])]
      .filter((p): p is string => !!p)
      .map((p) => urlFor('uploaded_file', { filename: p }));
    return {
      id: e.id,
      person_name: e.person_name || 'Primores',
      is_primores: !!e.is_primores,
      date_year: e.date_year,
      date_month: e.date_month,
      date_day: e.date_day,
      title: e.title,
      description: e.description || '',
      photo_url: photos[0] ?? null,
      photos,
      avatar_url: (e.person_name && avatars[e.person_name]) || null,
      color: (e.person_name && memberByName(e.person_name)?.color) || '#B91C1C',
      location_name: e.location_name,
      location_lat: e.location_lat,
      location_lng: e.location_lng,
      url: e.url,
    };
  });
  // Browsers always revalidate; Netlify's CDN keeps it for 5 minutes. Every change calls
  // invalidateEvents(), which purges this tag, so edits show up immediately anyway.
  return Response.json(result, {
    headers: {
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Netlify-CDN-Cache-Control': 'public, max-age=300, stale-while-revalidate=60, durable',
      'Netlify-Cache-Tag': 'events',
    },
  });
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
  const { id, photos } = await createEvent(rc, f, null, form.getAll('photo'), true);
  await audit(rc, 'event.submit', 'event', id, `Primores-evenement ingezonden: "${f.title}" (${dateText(f.date_year, f.date_month, f.date_day)})`, {
    photos: photos.length,
  });
  await invalidateEvents();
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
  const { id, photos } = await createEvent(rc, f, member.name, form.getAll('photo'), false);
  await audit(rc, 'event.submit', 'event', id, `Bijdrage van ${member.name} ingezonden: "${f.title}" (${dateText(f.date_year, f.date_month, f.date_day)})`, {
    photos: photos.length,
  });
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
  const [who] = (await db.sql`SELECT email FROM users WHERE id = ${row.user_id}`) as { email: string }[];
  await writeAudit({ userId: row.user_id, actor: who?.email ?? 'onbekend', action: 'login', entity: 'login', summary: 'Ingelogd via inloglink' });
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

  // Extra photos per event, as {filename,url} lists for the edit forms.
  const extras = await extraPhotos('all');
  const photosByEvent: Record<number, { filename: string; url: string }[]> = {};
  for (const e of [...pending, ...primores, ...approved]) {
    photosByEvent[e.id] = [e.photo_filename, ...(extras[e.id] ?? [])]
      .filter((p): p is string => !!p)
      .map((filename) => ({ filename, url: urlFor('uploaded_file', { filename }) }));
  }

  // Audit log (administrators only), 50 per page.
  const PAGE = 50;
  const auditPage = Math.max(1, Number(rc.url.searchParams.get('lp')) || 1);
  let auditRows: unknown[] = [];
  let auditTotal = 0;
  if (user.role === 'admin') {
    const [{ n }] = (await db.sql`SELECT COUNT(*)::int AS n FROM audit_log`) as { n: number }[];
    auditTotal = n;
    const raw = (await db.sql`SELECT id, at, actor, action, summary, details FROM audit_log
      ORDER BY at DESC, id DESC LIMIT ${PAGE} OFFSET ${(auditPage - 1) * PAGE}`) as {
      id: number; at: Date; actor: string; action: string; summary: string; details: unknown;
    }[];
    const fmt = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', dateStyle: 'short', timeStyle: 'short' });
    auditRows = raw.map((r) => ({ ...r, at_text: fmt.format(new Date(r.at)) }));
  }

  return page(rc, 'admin.html', {
    pending,
    primores_events: primores,
    approved_events: approved,
    users,
    photos_by_event: photosByEvent,
    audit_rows: auditRows,
    audit_page: auditPage,
    audit_pages: Math.max(1, Math.ceil(auditTotal / PAGE)),
    audit_total: auditTotal,
    action_labels: ACTION_LABELS,
    field_labels: FIELD_LABELS,
  });
});

// ── Admin: events ────────────────────────────────────────────────

/** Deletes an event with all its photos and logs a snapshot so it can be recreated by hand. */
async function removeEvent(rc: Rc, id: number, action: 'event.delete' | 'event.reject') {
  const extras = (await extraPhotos(id))[id] ?? [];
  const rows = (await db.sql`DELETE FROM events WHERE id = ${id} RETURNING *`) as EventRow[];
  const ev = rows[0];
  if (!ev) return;
  await Promise.all([ev.photo_filename, ...extras].map((f) => deletePhoto(rc.nf, f)));
  const who = ev.person_name ?? 'Primores';
  await audit(rc, action, 'event', id, `"${ev.title}" (${who}, ${dateText(ev.date_year, ev.date_month, ev.date_day)}) ${action === 'event.reject' ? 'afgewezen' : 'verwijderd'}`, {
    snapshot: {
      title: ev.title,
      person: who,
      date: dateText(ev.date_year, ev.date_month, ev.date_day),
      description: ev.description,
      location: ev.location_name,
      url: ev.url,
      photos: (ev.photo_filename ? 1 : 0) + extras.length,
    },
  });
  await invalidateEvents();
}

route('POST', 'admin_approve', 'superuser', async (rc) => {
  const id = Number(rc.params.eid);
  const rows = (await db.sql`UPDATE events SET approved = TRUE WHERE id = ${id} RETURNING title, person_name`) as {
    title: string;
    person_name: string | null;
  }[];
  if (rows[0]) {
    await audit(rc, 'event.approve', 'event', id, `"${rows[0].title}" van ${rows[0].person_name ?? 'Primores'} goedgekeurd`);
    await invalidateEvents();
  }
  rc.state.flash('Bijdrage goedgekeurd.');
  return toAdmin();
});

route('POST', 'admin_reject', 'admin', async (rc) => {
  await removeEvent(rc, Number(rc.params.eid), 'event.reject');
  rc.state.flash('Bijdrage afgewezen en verwijderd.');
  return toAdmin();
});

route('POST', 'admin_delete', 'admin', async (rc) => {
  await removeEvent(rc, Number(rc.params.eid), 'event.delete');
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
  const [old] = (await db.sql`SELECT * FROM events WHERE id = ${id}`) as EventRow[];
  if (!old) return notFound('Evenement niet gevonden');
  const oldExtras = (await extraPhotos(id))[id] ?? [];
  const oldList = [old.photo_filename, ...oldExtras].filter((p): p is string => !!p);

  // Photos: new uploads are added; only administrators may remove existing ones.
  const added = await saveEventPhotos(rc.nf, form.getAll('photo'));
  const removeRequested = new Set(form.getAll('remove_photo').map(String));
  const removed = rc.user?.role === 'admin' ? oldList.filter((p) => removeRequested.has(p)) : [];
  const finalList = [...oldList.filter((p) => !removed.includes(p)), ...added];
  if (finalList.length > MAX_PHOTOS_PER_EVENT) {
    await Promise.all(added.map((p) => deletePhoto(rc.nf, p)));
    rc.state.flash(`Een evenement kan maximaal ${MAX_PHOTOS_PER_EVENT} foto's hebben.`, 'error');
    return toAdmin(tab);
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

  const [cover = null, ...extras] = finalList;
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE events SET date_year=$1, date_month=$2, date_day=$3, title=$4, description=$5, photo_filename=$6,
          location_name=$7, location_lat=$8, location_lng=$9, url=$10, person_name=$11, is_primores=$12, approved=$13
        WHERE id=$14`,
      [f.date_year, f.date_month, f.date_day, f.title, f.description, cover, f.location_name, f.location_lat,
       f.location_lng, f.url, personName, isPrimores, approved, id],
    );
    await client.query('DELETE FROM event_photos WHERE event_id = $1', [id]);
    for (const [i, filename] of extras.entries()) {
      await client.query('INSERT INTO event_photos (event_id, filename, position) VALUES ($1,$2,$3)', [id, filename, i + 1]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    await Promise.all(added.map((p) => deletePhoto(rc.nf, p)));
    throw err;
  } finally {
    client.release();
  }
  await Promise.all(removed.map((p) => deletePhoto(rc.nf, p)));

  const place = (lat: number | null, lng: number | null) => (lat !== null && lng !== null ? `${lat}, ${lng}` : null);
  const changes: Changes = diffFields(
    {
      title: old.title, description: old.description, date: dateText(old.date_year, old.date_month, old.date_day),
      location_name: old.location_name, location: place(old.location_lat, old.location_lng), url: old.url,
      person_name: old.person_name ?? 'Primores',
    },
    {
      title: f.title, description: f.description, date: dateText(f.date_year, f.date_month, f.date_day),
      location_name: f.location_name, location: place(f.location_lat, f.location_lng), url: f.url,
      person_name: personName ?? 'Primores',
    },
  );
  if (added.length || removed.length) {
    changes.photos = [String(oldList.length), `${finalList.length} (+${added.length} / −${removed.length})`];
  }
  if (Object.keys(changes).length) {
    await audit(rc, 'event.edit', 'event', id, `"${f.title}" bewerkt`, { changes });
  }
  await invalidateEvents();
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
  const { id, photos } = await createEvent(rc, f, null, form.getAll('photo'), true);
  await audit(rc, 'event.add', 'event', id, `Primores-evenement "${f.title}" (${dateText(f.date_year, f.date_month, f.date_day)}) toegevoegd`, {
    photos: photos.length,
  });
  await invalidateEvents();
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
    await audit(rc, 'profile.upload', 'profile', null, `Profielfoto van ${name} bijgewerkt`);
    await invalidateEvents(); // the timeline shows these as avatars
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
  await audit(rc, 'profile.delete', 'profile', null, `Profielfoto van ${name} verwijderd`);
  await invalidateEvents();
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
  if (added.length) {
    await audit(rc, 'user.add', 'user', (added[0] as { id: number }).id, `Gebruiker ${email} toegevoegd als ${role}`);
    rc.state.flash(`Gebruiker ${email} toegevoegd.`);
  }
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
  const [before] = (await db.sql`SELECT email, name, role FROM users WHERE id = ${uid}`) as { email: string; name: string; role: string }[];
  await db.sql`UPDATE users SET name = ${name}, role = ${role} WHERE id = ${uid}`;
  if (before) {
    const changes = diffFields({ name: before.name, role: before.role }, { name, role });
    if (Object.keys(changes).length) await audit(rc, 'user.edit', 'user', uid, `Gebruiker ${before.email} gewijzigd`, { changes });
  }
  rc.state.flash('Gebruiker bijgewerkt.');
  return toAdmin('users');
});

route('POST', 'admin_users_delete', 'admin', async (rc) => {
  const uid = Number(rc.params.uid);
  if (uid === rc.state.userId) {
    rc.state.flash('Je kunt jezelf niet verwijderen.', 'error');
    return toAdmin('users');
  }
  const gone = (await db.sql`DELETE FROM users WHERE id = ${uid} RETURNING email, role`) as { email: string; role: string }[];
  if (gone[0]) await audit(rc, 'user.delete', 'user', uid, `Gebruiker ${gone[0].email} (${gone[0].role}) verwijderd`);
  rc.state.flash('Gebruiker verwijderd.');
  return toAdmin('users');
});

