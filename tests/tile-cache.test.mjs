import assert from 'node:assert/strict';
import test from 'node:test';
import { TileCache } from '../src/tiles/cache.ts';

test('deduplicates in-flight tiles and limits simultaneous requests', async () => {
  const requests = [];
  let complete;
  let notifications = 0;
  const cache = new TileCache((url) => {
    requests.push(url);
    return new Promise((resolve) => { complete = resolve; });
  }, () => notifications++, 4, 1);

  assert.equal(cache.get('first').status, 'loading');
  assert.equal(cache.get('first').status, 'loading');
  assert.equal(cache.get('second'), undefined);
  assert.deepEqual(requests, ['first']);
  complete('decoded image');
  await Promise.resolve();
  assert.equal(notifications, 1);
  assert.deepEqual(cache.get('first'), { status: 'ready', image: 'decoded image' });
  assert.equal(cache.get('second').status, 'loading');
});

test('negative caches missing tiles and retries after the configured interval', async (t) => {
  t.mock.method(Date, 'now', () => 100);
  let attempts = 0;
  const cache = new TileCache(async () => {
    if (++attempts === 1) throw new Error('404');
    return 'decoded';
  }, () => {}, 4, 1, 50);
  cache.get('tile');
  await Promise.resolve();
  assert.equal(cache.get('tile').status, 'missing');
  assert.equal(attempts, 1);
  t.mock.restoreAll();
  t.mock.method(Date, 'now', () => 151);
  assert.equal(cache.get('tile').status, 'loading');
  await Promise.resolve();
  assert.equal(cache.get('tile').status, 'ready');
});

test('evicts least recently used images and ignores late completions after disposal', async () => {
  let changes = 0;
  const cache = new TileCache(async (url) => url, () => changes++, 2);
  cache.get('a');
  cache.get('b');
  await Promise.resolve();
  assert.equal(cache.get('a').status, 'ready');
  cache.get('c');
  await Promise.resolve();
  assert.equal(cache.get('b').status, 'loading');
  cache.dispose();
  await Promise.resolve();
  assert.equal(changes, 3);
  assert.equal(cache.get('a'), undefined);
});
