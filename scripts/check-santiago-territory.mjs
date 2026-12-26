import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const directory = join(process.argv[2] ?? 'dist', 'experimentos/ciudad');
const [original, index] = await Promise.all(['index.json', 'b7-index.json']
  .map((name) => readFile(join(directory, name), 'utf8').then(JSON.parse)));
assert.deepEqual(index.sectors.slice(0, original.sectors.length), original.sectors);
assert.equal(index.dataSha256, original.dataSha256);
assert.deepEqual(index.district, original.district);
assert.deepEqual(index.environment, original.environment);
const extension = index.sectors.slice(original.sectors.length);
assert.equal(extension.length, index.territory.extension.sectors);
assert.ok(extension.length > 47, 'La cobertura debe superar la cantidad de sectores del halo anterior.');
assert.equal(index.territory.sourceBuildings, 5_461);
const sectors = new Map(index.sectors.map((sector) => [sector.id, sector]));
const membership = new Set();
for (const region of index.territory.regions) {
  for (const id of region.sectors) {
    assert.ok(!membership.has(id));
    membership.add(id);
    const { bounds } = sectors.get(id);
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(region.bounds[0][axis] <= bounds[0][axis]);
      assert.ok(region.bounds[1][axis] >= bounds[1][axis]);
    }
  }
}
assert.equal(membership.size, sectors.size);
const loader = new GLTFLoader();
let transferBytes = 0, triangles = 0, buildings = 0;
for (const item of extension) {
  assert.equal(item.scope, 'extension');
  assert.ok(item.horizon.length > 0);
  buildings += item.counts.edificios;
  for (const asset of item.horizon) {
    const bytes = await readFile(join(directory, asset.url));
    assert.equal(bytes.length, asset.transferBytes);
    const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    assert.equal(scene.children.length, 1);
    assert.ok(scene.children[0].isMesh);
    transferBytes += bytes.length;
    triangles += scene.children[0].geometry.index.count / 3;
  }
}
assert.equal(buildings, index.territory.extension.buildings);
assert.equal(triangles, index.territory.extension.triangles);
assert.equal(transferBytes, index.territory.extension.bytes);
const skirt = await readFile(join(directory, index.territory.surface));
assert.equal(skirt.length, index.territory.surfaceBytes);
const { scene } = await loader.parseAsync(skirt.buffer.slice(skirt.byteOffset, skirt.byteOffset + skirt.byteLength), '');
assert.equal(scene.children.length, 1);
assert.ok(scene.children[0].geometry.index.count > 0);
console.log(JSON.stringify(index.territory.extension));
