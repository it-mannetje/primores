import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickHighlights, todayInAmsterdam } from '../netlify/lib/highlights.ts';

let id = 0;
const ev = (date_year, date_month, date_day, title = 'x') => ({
  id: ++id, person_name: null, date_year, date_month, date_day, title, photo_filename: null,
});
const ids = (list) => list.map((h) => h.event.id);

test('events on exactly this day come first and replace the month list', () => {
  const a = ev(1998, 12, 20), b = ev(1993, 12, null), c = ev(2001, 3, 5);
  const h = pickHighlights([a, b, c], { year: 2026, month: 12, day: 20 });
  assert.deepEqual(ids(h.onThisDay), [a.id]);
  assert.deepEqual(h.thisMonth, []);
  assert.equal(h.onThisDay[0].yearsAgo, 28);
});

test('without a match on this day, the month is shown', () => {
  const a = ev(1993, 12, null), b = ev(1995, 12, 1), c = ev(2001, 3, 5);
  const h = pickHighlights([a, b, c], { year: 2026, month: 12, day: 20 });
  assert.deepEqual(h.onThisDay, []);
  assert.deepEqual(ids(h.thisMonth).sort(), [a.id, b.id].sort());
});

test('anniversaries are multiples of 5 years and not repeated', () => {
  const a = ev(2001, 6, null);        // 25 years ago
  const b = ev(2003, 6, null);        // 23 years ago
  const c = ev(1996, 12, null);       // 30 years ago, but already shown as "this month"
  const h = pickHighlights([a, b, c], { year: 2026, month: 12, day: 20 });
  assert.deepEqual(ids(h.anniversaries), [a.id]);
  assert.deepEqual(ids(h.thisMonth), [c.id]);
});

test('events from this year or the future are never highlighted', () => {
  const h = pickHighlights([ev(2026, 12, 20), ev(2030, 12, 20)], { year: 2026, month: 12, day: 20 });
  assert.deepEqual([h.onThisDay, h.thisMonth, h.anniversaries], [[], [], []]);
});

test('at most six per group, and the selection rotates with the day', () => {
  const many = Array.from({ length: 10 }, (_, i) => ev(1990 + i, 12, null));
  const d1 = pickHighlights(many, { year: 2026, month: 12, day: 1 });
  const d2 = pickHighlights(many, { year: 2026, month: 12, day: 2 });
  assert.equal(d1.thisMonth.length, 6);
  assert.notDeepEqual(ids(d1.thisMonth), ids(d2.thisMonth));
});

test('today is computed in Amsterdam time', () => {
  // 23:30 UTC on 31 Dec is already 1 Jan in Amsterdam (UTC+1).
  assert.deepEqual(todayInAmsterdam(new Date('2026-12-31T23:30:00Z')), { year: 2027, month: 1, day: 1 });
  assert.deepEqual(todayInAmsterdam(new Date('2026-07-01T12:00:00Z')), { year: 2026, month: 7, day: 1 });
});
