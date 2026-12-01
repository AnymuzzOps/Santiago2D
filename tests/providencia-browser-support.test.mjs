import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeStadiaRequest, captureWithRetry, requestLocation, safeError, withDeadline } from '../scripts/providencia-browser-support.mjs';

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

test('a compositor timeout is bounded and the fallback records each result without leaking the key', async () => {
  const attempts = [];
  await captureWithRetry([
    ['CDP', () => withDeadline(() => new Promise(() => {}), 10, 'CDP secret')],
    ['Playwright', async () => {}],
  ], attempts, 'secret');
  assert.deepEqual(attempts.map(({ method, ok }) => [method, ok]), [['CDP', false], ['Playwright', true]]);
  assert.match(attempts[0].error.message, /CDP \[redactado\]: plazo de 10 ms agotado/);
  assert.ok(attempts.every(({ ms }) => Number.isInteger(ms) && ms >= 0));
});

test('two failed capture attempts remain a visual failure', async () => {
  const attempts = [];
  const fail = async () => { throw new Error('captura fallida'); };
  await assert.rejects(captureWithRetry([['CDP', fail], ['Playwright', fail]], attempts), /Se agotaron/);
  assert.deepEqual(attempts.map(({ ok }) => ok), [false, false]);
});
