import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.Netlify = { env: { get: (k) => (k === 'SESSION_SECRET' ? 'test-secret' : undefined) } };
const { RequestState } = await import('../netlify/lib/session.ts');

const cookieOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const reqWith = (cookie) => new Request('https://x.test/', { headers: cookie ? { cookie } : {} });

test('login cookie round-trips', () => {
  const a = new RequestState(reqWith(''), true);
  a.login(42);
  const res = a.apply(new Response('ok'));
  assert.match(res.headers.getSetCookie()[0], /HttpOnly.*SameSite=Lax.*Secure/);
  assert.equal(new RequestState(reqWith(cookieOf(res)), true).userId, 42);
});

test('tampered or foreign cookies are ignored', () => {
  const a = new RequestState(reqWith(''), true);
  a.login(1);
  const good = cookieOf(a.apply(new Response('')));
  const forged = good.replace(/^pr_session=[^.]+/, 'pr_session=' + Buffer.from(JSON.stringify({ uid: 2, exp: 9e9 })).toString('base64url'));
  assert.equal(new RequestState(reqWith(forged), true).userId, null);
  assert.equal(new RequestState(reqWith('pr_session=garbage'), true).userId, null);
});

test('flash messages are shown once', () => {
  const a = new RequestState(reqWith(''), false);
  a.flash('Opgeslagen', 'success');
  const cookie = cookieOf(a.apply(new Response('')));
  const b = new RequestState(reqWith(cookie), false);
  assert.deepEqual(b.takeFlashes(), [['success', 'Opgeslagen']]);
  const cleared = b.apply(new Response('')).headers.getSetCookie().join(' ');
  assert.match(cleared, /pr_flash=;.*Max-Age=0/);
});
