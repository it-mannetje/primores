import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEventForm } from '../netlify/lib/form.ts';
import { maxYear } from '../netlify/lib/config.ts';

const form = (o) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.append(k, v); return fd; };
const parse = (o) => parseEventForm(form({ date_year: '1998', title: 'Kerstdiner', ...o }));

test('valid minimal event', () => {
  const { fields, errors } = parse({});
  assert.deepEqual(errors, []);
  assert.equal(fields.date_year, 1998);
  assert.equal(fields.date_month, null);
});

test('year range follows the current year', () => {
  assert.equal(parse({ date_year: '1939' }).errors.length, 1);
  assert.equal(parse({ date_year: String(maxYear()) }).errors.length, 0);
  assert.equal(parse({ date_year: String(maxYear() + 1) }).errors.length, 1);
  assert.equal(parse({ date_year: 'abc' }).errors.length, 1);
});

test('rejects impossible dates', () => {
  assert.ok(parse({ date_month: '2', date_day: '30' }).errors.includes('Deze datum bestaat niet.'));
  assert.deepEqual(parse({ date_month: '2', date_day: '29', date_year: '2000' }).errors, []);
  assert.ok(parse({ date_month: '13' }).errors.includes('Ongeldige maand.'));
});

test('title is required and limited', () => {
  assert.ok(parse({ title: '   ' }).errors.includes('Een titel is verplicht.'));
  assert.equal(parse({ title: 'x'.repeat(121) }).errors.length, 1);
});

test('coordinates must be in range and come as a pair', () => {
  assert.ok(parse({ location_lat: '91', location_lng: '5' }).errors.includes('Ongeldige breedtegraad.'));
  const only = parse({ location_lat: '52.1' });
  assert.equal(only.fields.location_lat, null);
  assert.equal(only.fields.location_lng, null);
  assert.equal(parse({ location_lat: '52.1', location_lng: '5.1' }).fields.location_lat, 52.1);
});

test('only http(s) URLs are accepted', () => {
  assert.equal(parse({ url: 'javascript:alert(1)' }).errors.length, 1);
  assert.equal(parse({ url: 'data:text/html,<script>' }).errors.length, 1);
  assert.deepEqual(parse({ url: 'https://example.com/a?b=1' }).errors, []);
  assert.equal(parse({ url: 'https://example.com/' + 'a'.repeat(500) }).errors.length, 1);
});

test('long free text is truncated', () => {
  const { fields } = parse({ description: 'd'.repeat(6000), location_name: 'l'.repeat(300) });
  assert.equal(fields.description.length, 5000);
  assert.equal(fields.location_name.length, 200);
});
