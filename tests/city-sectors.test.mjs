import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('phase 6 sectors preserve the validated source and refer to one licensed KTX2 atlas', () => {
  const root = new URL('../public/experimentos/ciudad/', import.meta.url);
  const read = (name) => readFileSync(new URL(name, root));
  const index = JSON.parse(read('index.json'));
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(index.dataSha256, sha(read('../../premium/r1/buildings.geojson')));
  const atlas = read(index.atlas.url);
  assert.equal(index.atlas.sha256, sha(atlas));
  assert.equal(atlas.subarray(1, 7).toString(), 'KTX 20');
  assert.equal(new Set(index.sectors.map(({ id }) => id)).size, index.sectors.length);
  for (const sector of index.sectors) {
    assert.ok(sector.geographic.west < sector.geographic.east);
    assert.ok(sector.geographic.south < sector.geographic.north);
    for (const asset of [...sector.horizon, ...sector.detail]) {
      const bytes = read(asset.url);
      assert.equal(bytes.length, asset.transferBytes);
      const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
      assert.ok(doc.extensionsRequired.includes('EXT_meshopt_compression'));
      assert.ok(doc.extensionsRequired.includes('KHR_texture_basisu'));
      assert.deepEqual(doc.images.map(({ uri }) => uri), [index.atlas.url]);
      const facade = doc.materials.find(({ name }) => name === 'Atlas Santiago2D');
      assert.deepEqual(facade.pbrMetallicRoughness.baseColorTexture, { index: 0 });
      assert.ok(asset.geometryBytes > 0);
    }
  }
  const [tower] = index.landmarks;
  assert.equal(tower.replace, 2359421898);
  assert.equal(tower.height, 300);
  assert.equal(tower.license, 'CC BY 4.0');
  assert.equal(read(tower.url).subarray(0, 4).toString(), 'glTF');
  assert.equal(read(tower.fallback.url).length, tower.fallback.transferBytes);
});
