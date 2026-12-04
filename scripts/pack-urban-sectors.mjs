import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chunkKey, origin, projectLocal } from '../src/map/urban/footprints.ts';
import { footprintBounds } from '../src/map/premium/district.ts';

const source = 'public/experimentos/providencia';
const output = process.argv[2] || 'public/experimentos/ciudad';
const pack = process.env.GLTFPACK || 'gltfpack';
const data = JSON.parse(await readFile(join(source, 'lab.json')));
const geoBytes = await readFile('public/premium/r1/buildings.geojson');
assert.equal(createHash('sha256').update(geoBytes).digest('hex'), data.dataSha256);
const geo = JSON.parse(geoBytes);
const towerId = 2359421898;
function inside(feature, padding = 0) {
  const bounds = footprintBounds(feature.geometry);
  return bounds && bounds.east >= data.bounds.west - padding && bounds.west <= data.bounds.east + padding
    && bounds.north >= data.bounds.south - padding && bounds.south <= data.bounds.north + padding;
}
await mkdir(output, { recursive: true });

function splitGlb(bytes) {
  const length = bytes.readUInt32LE(12);
  return { doc: JSON.parse(bytes.subarray(20, 20 + length)), binary: bytes.subarray(28 + length) };
}
function glb(doc, payload) {
  const json = Buffer.from(JSON.stringify(doc));
  const padded = Math.ceil(json.length / 4) * 4;
  const bytes = Buffer.alloc(28 + padded + payload.length);
  bytes.write('glTF');
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(padded, 12);
  bytes.write('JSON', 16);
  bytes.fill(32, 20, 20 + padded);
  json.copy(bytes, 20);
  bytes.writeUInt32LE(payload.length, 20 + padded);
  bytes.write('BIN\0', 24 + padded);
  payload.copy(bytes, 28 + padded);
  return bytes;
}

let atlas;
function detachAtlas(bytes) {
  const { doc, binary } = splitGlb(bytes);
  assert.equal(doc.images.length, 1);
  assert.equal(doc.images[0].bufferView, 0);
  const image = doc.bufferViews[0], start = image.byteOffset ?? 0;
  assert.equal(start, 0);
  const end = Math.ceil(image.byteLength / 4) * 4;
  const imageBytes = binary.subarray(0, image.byteLength);
  if (atlas) assert.deepEqual(imageBytes, atlas, 'Los sectores deben compartir exactamente el mismo atlas');
  else atlas = Buffer.from(imageBytes);
  const remaining = binary.subarray(end);
  doc.images[0] = { uri: 'facade.ktx2', mimeType: 'image/ktx2' };
  // Retain buffer-view indices because all accessors refer to them.
  doc.bufferViews[0] = { buffer: 0, byteLength: 4 };
  for (const view of doc.bufferViews.slice(1)) {
    for (const ref of [view, view.extensions?.EXT_meshopt_compression]) {
      if (ref?.buffer !== 0) continue;
      assert.ok(ref.byteOffset >= end);
      ref.byteOffset -= end;
    }
  }
  doc.buffers[0].byteLength -= end;
  assert.equal(doc.buffers[0].byteLength, remaining.length);
  return glb(doc, remaining);
}

const scratch = await mkdtemp(join(tmpdir(), 'santiago-sectors-'));
const sectors = new Map();
let total = 0;
const anchor = projectLocal([-70.6067915, -33.4169269]);
let fallback;
try {
  const dataset = join(scratch, 'pilot.geojson');
  const haloSource = join(scratch, 'halo.geojson');
  const towerSource = join(scratch, 'tower.geojson');
  await writeFile(dataset, JSON.stringify({ ...geo, features: geo.features.filter((feature) => inside(feature) && feature.id !== towerId) }));
  await writeFile(haloSource, JSON.stringify({ ...geo, features: geo.features.filter((feature) => !inside(feature) && inside(feature, 0.0027)) }));
  await writeFile(towerSource, JSON.stringify({ ...geo, features: geo.features.filter(({ id }) => id === towerId) }));
  function exportLod(path, directory, lod) {
    const result = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/export-urban.mjs', path,
      directory, String(lod), join(source, 'environment.json')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  }
  function optimize(input, result) {
    const process = spawnSync(pack, ['-i', input, '-o', result, '-c', '-tc', '-vtf', '-tj', '1'], { encoding: 'utf8' });
    assert.equal(process.status, 0, process.stderr || process.error?.message);
  }
  for (const [tier, lod] of [['horizon', 1], ['detail', 2], ['halo', 1]]) {
    const folder = join(scratch, tier);
    exportLod(tier === 'halo' ? haloSource : dataset, folder, lod);
    const { chunks } = JSON.parse(await readFile(join(folder, 'manifest.json')));
    for (const chunk of chunks) {
      const input = join(folder, chunk.name);
      const result = join(scratch, 'packed.glb');
      optimize(input, result);
      const asset = detachAtlas(await readFile(result));
      const name = tier + '-' + chunk.name.replace(/\.gz$/, '');
      await writeFile(join(output, name), asset);
      const { doc } = splitGlb(asset);
      const geometryBytes = doc.buffers.slice(1).reduce((sum, buffer) => sum + buffer.byteLength, 0);
      const cell = tier === 'halo' ? `halo:${chunk.cell}` : chunk.cell;
      const sector = sectors.get(cell) ?? { id: cell, scope: tier === 'halo' ? 'halo' : 'pilot',
        bounds: chunk.bounds.map((point) => [...point]), horizon: [], detail: [] };
      for (let i = 0; i < 3; i++) {
        sector.bounds[0][i] = Math.min(sector.bounds[0][i], chunk.bounds[0][i]);
        sector.bounds[1][i] = Math.max(sector.bounds[1][i], chunk.bounds[1][i]);
      }
      sector[tier === 'halo' ? 'horizon' : tier].push({ url: name, transferBytes: asset.length, geometryBytes });
      sectors.set(cell, sector);
      total += asset.length;
    }
  }
  const folder = join(scratch, 'fallback');
  exportLod(towerSource, folder, 1);
  const { chunks: [towerChunk] } = JSON.parse(await readFile(join(folder, 'manifest.json')));
  const tmp = join(scratch, 'packed.glb');
  optimize(join(folder, towerChunk.name), tmp);
  const payload = detachAtlas(await readFile(tmp));
  await writeFile(join(output, 'tower-fallback.glb'), payload);
  fallback = { url: 'tower-fallback.glb', transferBytes: payload.length,
    geometryBytes: splitGlb(payload).doc.buffers[1].byteLength };
} finally {
  await rm(scratch, { recursive: true, force: true });
}
await writeFile(join(output, 'facade.ktx2'), atlas);
const coordinates = new Map();
for (const feature of geo.features) {
  if (!inside(feature)) continue;
  const bounds = footprintBounds(feature.geometry);
  const a = projectLocal([bounds.west, bounds.north]), b = projectLocal([bounds.east, bounds.south]);
  coordinates.set(feature.id, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, b[0] - a[0], b[1] - a[1]]);
}
const landmarks = [{ name: 'Gran Torre Costanera', url: 'gran-torre-costanera.glb', cell: chunkKey(anchor),
  anchor, fallback, height: 300, approximate: true, license: 'CC BY 4.0',
  source: 'https://www.openstreetmap.org/way/1179710949', replace: 2359421898 }];
function centerOf(position) {
  const [ox, oz] = projectLocal([0, 0]);
  const scale = 40075016.686 * Math.cos(origin[1] * Math.PI / 180);
  const lon = (position[0] - ox) / scale * 360;
  const lat = Math.atan(Math.sinh(-2 * Math.PI * (position[2] - oz) / scale)) * 180 / Math.PI;
  return [lon, lat];
}
for (const sector of sectors.values()) {
  const [west, north] = centerOf(sector.bounds[0]);
  const [east, south] = centerOf(sector.bounds[1]);
  sector.geographic = { west, south, east, north };
}
await writeFile(join(output, 'index.json'), JSON.stringify({
  version: 1, projection: 'EPSG:3857 local, east-up-south', district: { geographic: data.bounds,
    center: data.center, origin: data.origin, targetHeight: data.targetHeight, scale: data.scale },
  dataSha256: data.dataSha256, atlas: { url: 'facade.ktx2', bytes: atlas.length, sha256: createHash('sha256').update(atlas).digest('hex') },
  environment: { model: '../providencia/environment.glb', data: '../providencia/environment.json' },
  sectors: [...sectors.values()], landmarks, contacts: [...coordinates.values()],
}, null, 2));
console.log(`${sectors.size} sectores, ${total} bytes GLB, atlas compartido de ${atlas.length} bytes`);
