import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateText, diffFields } from '../netlify/lib/audit.ts';

test('diffFields returns only what changed, as readable strings', () => {
  const changes = diffFields(
    { title: 'Oud', description: null, location_name: 'Haarlem' },
    { title: 'Nieuw', description: '', location_name: 'Haarlem' },
  );
  assert.deepEqual(changes, { title: ['Oud', 'Nieuw'] }); // null and '' both read as "—": no change
});

test('empty values are shown as a dash', () => {
  assert.deepEqual(diffFields({ url: null }, { url: 'https://x.nl' }), { url: ['—', 'https://x.nl'] });
});

test('long texts are clipped so the log stays small', () => {
  const [, after] = diffFields({ description: 'a' }, { description: 'b'.repeat(1000) }).description;
  assert.ok(after.length <= 301);
});

test('dateText joins the known parts', () => {
  assert.equal(dateText(1998, 3, 12), '12-03-1998');
  assert.equal(dateText(1998, 3, null), '03-1998');
  assert.equal(dateText(1998, null, null), '1998');
});
