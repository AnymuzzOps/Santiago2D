import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeStadiaRequest, requestLocation, safeError } from '../scripts/providencia-browser-support.mjs';

test('Stadia key stays scoped to the exact HTTPS origin and replaces an existing query key', () => {
  const source = 'https://tiles.stadiamaps.com/data/openmaptiles.json?api_key=old&format=mvt';
  const authorized = new URL(authorizeStadiaRequest(source, 'a+secret'));
  assert.deepEqual(authorized.searchParams.getAll('api_key'), ['a+secret']);
  assert.equal(authorized.searchParams.get('format'), 'mvt');
  for (const url of ['https://tiles.stadiamaps.com.example.org/data.json', 'http://tiles.stadiamaps.com/data.json', 'http://localhost/file']) {
    assert.equal(authorizeStadiaRequest(url, 'a+secret'), url);
  }
});

test('diagnostics strip URL queries, HTTP credentials and known raw or encoded secrets', () => {
  assert.equal(requestLocation('https://user:secret@tiles.stadiamaps.com/a.pbf?api_key=a+secret#foo'), 'https://tiles.stadiamaps.com/a.pbf');
  const record = safeError(new Error('request http://localhost/service?token=abc api_key=z raw a+secret encoded a%2Bsecret'), 'a+secret');
  for (const value of ['token=abc', 'api_key=z', 'a+secret', 'a%2Bsecret']) assert.ok(!record.message.includes(value));
  assert.match(record.message, /localhost\/service/);
});
