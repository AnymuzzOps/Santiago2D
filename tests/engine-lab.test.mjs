import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';

test('experimental assets use the verified dataset and their declared byte budgets', () => {
  const dir = new URL('../public/experimentos/providencia/', import.meta.url);
  const lab = JSON.parse(readFileSync(new URL('lab.json', dir), 'utf8'));
  const source = readFileSync(new URL('../public/premium/r1/buildings.geojson', import.meta.url));
  assert.equal(createHash('sha256').update(source).digest('hex'), lab.dataSha256);
  assert.ok(lab.count > 0 && lab.count < JSON.parse(source).features.length);
  for (const [depth, chunks] of [[1, lab.low], [2, lab.high]]) {
    assert.ok(chunks.length > 0);
    for (const { name, decodedBytes, transferBytes } of chunks) {
      const file = readFileSync(new URL(`lod${depth}/${name}`, dir));
      assert.equal(file.length, transferBytes);
      const model = gunzipSync(file);
      assert.equal(model.length, decodedBytes);
      assert.equal(model.toString('ascii', 0, 4), 'glTF');
    }
  }
  for (let level = 0; level <= 2; level++) {
    for (let index = 0; index < 4 ** level; index++) {
      assert.ok(statSync(new URL(`iso/${level}/${index}.webp`, dir)).size > 0);
    }
  }
});
