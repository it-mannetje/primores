import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decadesOf, escapeLike, parseOverviewFilters } from '../netlify/lib/filters.ts';

const parse = (qs) => parseOverviewFilters(new URLSearchParams(qs));

test('defaults', () => {
  assert.deepEqual(parse(''), { persoon: 'all', q: '', decade: null, year: null });
});

test('person must be all, primores or a real member', () => {
  assert.equal(parse('persoon=Bart').persoon, 'Bart');
  assert.equal(parse('persoon=primores').persoon, 'primores');
  assert.equal(parse("persoon=x'; DROP TABLE events;--").persoon, 'all');
});

test('year and decade only accept 4 digits; a decade is rounded down', () => {
  assert.equal(parse('jaar=1998').year, 1998);
  assert.equal(parse('jaar=19x8').year, null);
  assert.equal(parse('jaar=98').year, null);
  assert.equal(parse('decennium=1997').decade, 1990);
});

test('search text is trimmed and capped', () => {
  assert.equal(parse('q=%20kerst%20').q, 'kerst');
  assert.equal(parse('q=' + 'a'.repeat(500)).q.length, 100);
});

test('escapeLike makes wildcards literal', () => {
  assert.equal(escapeLike('100%_sure\\'), '100\\%\\_sure\\\\');
});

test('decadesOf lists each decade once, ascending', () => {
  assert.deepEqual(decadesOf([2005, 1993, 1999, 1994, 2001]), [1990, 2000]);
});
