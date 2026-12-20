import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
globalThis.location = { href: 'https://canon.test/kaart' };
await import('../public/static/js/safe.js');

test('esc neutralises markup and quotes', () => {
  assert.equal(esc('<img src=x onerror="a()">\'&'), '&lt;img src=x onerror=&quot;a()&quot;&gt;&#39;&amp;');
  assert.equal(esc(null), '');
  assert.equal(esc(1998), '1998');
});

test('safeUrl only allows http(s)', () => {
  assert.equal(safeUrl('https://example.com/x'), 'https://example.com/x');
  assert.equal(safeUrl('/uploads/a.jpg'), 'https://canon.test/uploads/a.jpg');
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl('data:text/html,<script>'), '');
  // no link when there is nothing to link to
  for (const empty of [null, undefined, '', '   ']) assert.equal(safeUrl(empty), '');
});

test('safeColor falls back for anything that is not a hex colour', () => {
  assert.equal(safeColor('#e67e22'), '#e67e22');
  assert.equal(safeColor('red;background:url(x)'), '#B91C1C');
});

test('escMultiline keeps line breaks but not markup', () => {
  assert.equal(escMultiline('a\n<b>'), 'a<br>&lt;b&gt;');
});
