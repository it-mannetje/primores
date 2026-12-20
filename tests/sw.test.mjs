import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const SOURCE = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

/** Runs sw.js against an in-memory CacheStorage and a scriptable "network". */
function boot(network) {
  const store = new Map();
  const keyOf = (r) => (typeof r === 'string' ? new URL(r, 'http://x.test').href : r.url);
  const open = async (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      match: async (r) => m.get(keyOf(r))?.clone(),
      put: async (r, res) => void m.set(keyOf(r), res),
      add: async (r) => void m.set(keyOf(r), await sandbox.fetch(r)),
      keys: async () => [...m.keys()].map((url) => ({ url })),
      delete: async (r) => m.delete(keyOf(r)),
    };
  };
  const caches = {
    open,
    keys: async () => [...store.keys()],
    delete: async (n) => store.delete(n),
    match: async (r) => {
      for (const m of store.values()) if (m.has(keyOf(r))) return m.get(keyOf(r)).clone();
    },
  };
  const listeners = {};
  const calls = [];
  const sandbox = {
    Response, URL, console, caches,
    location: { origin: 'http://x.test' },
    fetch: async (r) => { calls.push(keyOf(r)); return network(keyOf(r)); },
    self: {
      addEventListener: (type, fn) => (listeners[type] = fn),
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  const fire = async (type, request) => {
    let result; let waited;
    listeners[type]({ request, respondWith: (p) => (result = p), waitUntil: (p) => (waited = p) });
    await waited;
    return result === undefined ? undefined : await result;
  };
  const get = (path, mode = 'cors') => ({ url: 'http://x.test' + path, method: 'GET', mode });
  return { store, calls, fire, get, listeners };
}

const ok = (body) => new Response(body, { status: 200 });
const offline = () => { throw new TypeError('offline'); };

test('install precaches the offline page', async () => {
  const sw = boot(() => ok('offline page'));
  await sw.fire('install');
  assert.ok([...sw.store.get('pages-v1').keys()].some((u) => u.endsWith('/offline.html')));
});

test('pages: fresh from the network, last copy when offline, then the offline page', async () => {
  let up = true;
  const sw = boot((u) => { if (!up) offline(); return ok('page for ' + u); });
  await sw.fire('install');
  const first = await sw.fire('fetch', sw.get('/overzicht', 'navigate'));
  assert.match(await first.text(), /page for .*\/overzicht/);
  up = false;
  const cached = await sw.fire('fetch', sw.get('/overzicht', 'navigate'));
  assert.match(await cached.text(), /page for .*\/overzicht/);
  const unseen = await sw.fire('fetch', sw.get('/nooit-bezocht', 'navigate'));
  assert.match(await unseen.text(), /page for .*offline\.html/); // the precached offline page
});

test('/api/events is network first, with the last copy as fallback', async () => {
  let up = true;
  const sw = boot(() => { if (!up) offline(); return ok('[1]'); });
  assert.equal(await (await sw.fire('fetch', sw.get('/api/events'))).text(), '[1]');
  up = false;
  assert.equal(await (await sw.fire('fetch', sw.get('/api/events'))).text(), '[1]');
});

test('the admin area, non-GET requests and other origins are never handled', async () => {
  const sw = boot(() => ok('x'));
  assert.equal(await sw.fire('fetch', sw.get('/admin', 'navigate')), undefined);
  assert.equal(await sw.fire('fetch', sw.get('/admin/auth/abc', 'navigate')), undefined);
  assert.equal(await sw.fire('fetch', { ...sw.get('/inzenden/Eric'), method: 'POST' }), undefined);
  assert.equal(await sw.fire('fetch', { url: 'https://unpkg.com/leaflet.js', method: 'GET', mode: 'cors' }), undefined);
  assert.equal(sw.calls.length, 0);
});

test('event photos are cache first; /static is stale-while-revalidate', async () => {
  let version = 1;
  const sw = boot((u) => ok(u + ' v' + version));
  await sw.fire('fetch', sw.get('/uploads/abc123.jpg'));
  version = 2;
  assert.match(await (await sw.fire('fetch', sw.get('/uploads/abc123.jpg'))).text(), /v1$/); // no refetch
  assert.equal(sw.calls.filter((c) => c.endsWith('abc123.jpg')).length, 1);

  await sw.fire('fetch', sw.get('/static/css/style.css'));          // v2 cached
  version = 3;
  assert.match(await (await sw.fire('fetch', sw.get('/static/css/style.css'))).text(), /v2$/); // stale copy now...
  await new Promise((r) => setTimeout(r, 10));
  assert.match(await (await sw.fire('fetch', sw.get('/static/css/style.css'))).text(), /v3$/); // ...updated behind the scenes
});

test('profile photos are revalidated because their file name stays the same', async () => {
  let version = 1;
  const sw = boot((u) => ok('p v' + version));
  await sw.fire('fetch', sw.get('/uploads/profile_bart.png'));
  version = 2;
  await sw.fire('fetch', sw.get('/uploads/profile_bart.png'));
  await new Promise((r) => setTimeout(r, 10));
  assert.match(await (await sw.fire('fetch', sw.get('/uploads/profile_bart.png'))).text(), /v2$/);
});

test('activate removes caches from older versions', async () => {
  const sw = boot(() => ok('x'));
  await (await (async () => sw.store.set('pages-v0', new Map()))());
  await sw.fire('activate');
  assert.ok(!sw.store.has('pages-v0'));
});
