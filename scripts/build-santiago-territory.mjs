import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Color } from 'three';
import { chunkKey, groundFootprint, projectLocal, readFootprint } from '../src/map/urban/footprints.ts';
import { buildChunk } from '../src/map/urban/mesh.ts';
import { footprintBounds } from '../src/map/premium/district.ts';

const output = join(process.argv[2] ?? 'dist', 'experimentos/ciudad');
const source = 'public/premium/r1/buildings.geojson';
const [index, environment, sourceBytes] = await Promise.all([
  readFile(join(output, 'index.json'), 'utf8').then(JSON.parse),
  readFile('public/experimentos/providencia/environment.json', 'utf8').then(JSON.parse),
  readFile(source),
]);
const geojson = JSON.parse(sourceBytes);
assert.equal(index.version, 1);
assert.equal(createHash('sha256').update(sourceBytes).digest('hex'), index.dataSha256);
assert.equal(geojson.features.length, 5_461);

const { terrain } = environment;
const [west, north, east, south] = terrain.bounds;
const [pilotWest, pilotSouth, pilotEast, pilotNorth] = ['west', 'south', 'east', 'north']
  .map((axis) => index.district.geographic[axis]);
// This is the existing v1 packer's halo. Reproduce its footprint intersection rule
// so that no geometry in the existing core or halo is generated twice.
const haloPadding = 0.0027;
const seen = new Set();
const added = new Set();
const cells = new Map();
let skipped = 0;

function heightAt(x, z) {
  const last = terrain.size - 1;
  const px = Math.max(0, Math.min(last, (x - west) * last / (east - west)));
  const pz = Math.max(0, Math.min(last, (z - north) * last / (south - north)));
  const col = Math.min(last - 1, Math.floor(px));
  const row = Math.min(last - 1, Math.floor(pz));
  const u = px - col, v = pz - row;
  const at = row * terrain.size + col, values = terrain.heights;
  return (values[at] * (1 - u) + values[at + 1] * u) * (1 - v)
    + (values[at + terrain.size] * (1 - u) + values[at + terrain.size + 1] * u) * v;
}

for (const feature of geojson.features) {
  assert.ok(!seen.has(feature.id), 'ID de huella duplicado');
  seen.add(feature.id);
  const bounds = footprintBounds(feature.geometry);
  if (!bounds) { skipped++; continue; }
  if (bounds.east >= pilotWest - haloPadding && bounds.west <= pilotEast + haloPadding
    && bounds.north >= pilotSouth - haloPadding && bounds.south <= pilotNorth + haloPadding) continue;
  const entry = readFootprint(feature);
  if (!entry) { skipped++; continue; }
  const cell = chunkKey(projectLocal(entry.center));
  const building = groundFootprint(entry, ([lon, lat]) => heightAt(...projectLocal([lon, lat])));
  // Align exterior foundations to the interpolated skirt at their furthest corner.
  building.foundation -= 0.25;
  if (!cells.has(cell)) cells.set(cell, []);
  cells.get(cell).push({ building, bounds });
}

function union(a, b) {
  return [a[0].map((value, axis) => Math.min(value, b[0][axis])),
    a[1].map((value, axis) => Math.max(value, b[1][axis]))];
}

function viewGLB({ positions, normals, colors }, material) {
  const vertexMap = new Map();
  const position = [], normal = [], color = [], indices = [];
  let bounds = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let at = 0; at < positions.length; at += 3) {
    const p = [positions[at], positions[at + 1], positions[at + 2]];
    const n = [normals[at], normals[at + 1], normals[at + 2]].map((value) => Math.round(value * 127));
    const c = [colors[at], colors[at + 1], colors[at + 2]].map((value) => Math.round(value * 255));
    const key = [...p, ...n, ...c].join(',');
    let index = vertexMap.get(key);
    if (index === undefined) {
      index = position.length / 3;
      vertexMap.set(key, index);
      position.push(...p);
      normal.push(...n, 0); // Pad normalized VEC3 attributes to a four-byte stride.
      color.push(...c, 255);
      bounds = union(bounds, [p, p]);
    }
    indices.push(index);
  }
  assert.ok(indices.length > 0);
  const wide = position.length / 3 > 65_536;
  const bufferBytes = [
    Buffer.from(Float32Array.from(position).buffer),
    Buffer.from(Int8Array.from(normal).buffer),
    Buffer.from(Uint8Array.from(color).buffer),
    Buffer.from((wide ? Uint32Array : Uint16Array).from(indices).buffer),
  ];
  const geometryBytes = bufferBytes.reduce((sum, buffer) => sum + buffer.length, 0);
  const bin = Buffer.concat([...bufferBytes, Buffer.alloc((4 - geometryBytes % 4) % 4)]);
  let byteOffset = 0;
  const bufferViews = bufferBytes.map((buffer, index) => {
    const view = { buffer: 0, byteOffset, byteLength: buffer.length, target: index === 3 ? 34963 : 34962 };
    if (index === 1 || index === 2) view.byteStride = 4;
    byteOffset += buffer.length;
    return view;
  });
  const count = position.length / 3;
  const gltf = {
    asset: { version: '2.0', generator: 'Santiago2D territory' },
    extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: material, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.93 } }],
    accessors: [
      { bufferView: 0, type: 'VEC3', componentType: 5126, count, min: bounds[0], max: bounds[1] },
      { bufferView: 1, type: 'VEC3', componentType: 5120, normalized: true, count },
      { bufferView: 2, type: 'VEC3', componentType: 5121, normalized: true, count },
      { bufferView: 3, type: 'SCALAR', componentType: wide ? 5125 : 5123, count: indices.length },
    ],
    buffers: [{ byteLength: bin.length }], bufferViews,
  };
  const json = Buffer.from(JSON.stringify(gltf));
  const padding = (4 - json.length % 4) % 4;
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + json.length + padding + bin.length, 8);
  header.writeUInt32LE(json.length + padding, 12);
  header.write('JSON', 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  const bytes = Buffer.concat([header, json, Buffer.alloc(padding, 32), binHeader, bin]);
  return { bytes, geometryBytes, bounds, triangles: indices.length / 3 };
}

function geographicUnion(entries) {
  return {
    west: Math.min(...entries.map(({ west }) => west)),
    south: Math.min(...entries.map(({ south }) => south)),
    east: Math.max(...entries.map(({ east }) => east)),
    north: Math.max(...entries.map(({ north }) => north)),
  };
}

await mkdir(output, { recursive: true });
let extensionBytes = 0, triangles = 0;
const extension = [];
for (const [cell, entries] of [...cells].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
  const sector = { id: 'extension:' + cell, scope: 'extension', horizon: [], detail: [],
    geographic: geographicUnion(entries.map(({ bounds }) => bounds)), counts: { edificios: 0, estimadas: 0 } };
  let bounds = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  const buildings = entries.map(({ building }) => building);
  for (let at = 0; at < buildings.length; at += 32) {
    const batch = buildings.slice(at, at + 32);
    const mesh = buildChunk(batch, 1);
    const ids = new Set(mesh.ids);
    skipped += batch.length - ids.size;
    if (!ids.size) continue;
    ids.forEach((id) => { assert.ok(!added.has(id)); added.add(id); });
    sector.counts.edificios += ids.size;
    sector.counts.estimadas += batch.filter(({ id, heightOrigin }) => ids.has(id) && heightOrigin === 'estimada').length;
    const asset = viewGLB(mesh, 'Santiago Next · Volúmenes OSM');
    bounds = union(bounds, asset.bounds);
    const url = 'extension-' + cell.replace('/', '_') + '-' + at + '.glb';
    await writeFile(join(output, url), asset.bytes);
    sector.horizon.push({ url, transferBytes: asset.bytes.length, geometryBytes: asset.geometryBytes });
    extensionBytes += asset.bytes.length;
    triangles += asset.triangles;
  }
  if (sector.horizon.length) extension.push({ ...sector, bounds });
}
assert.ok(extension.length && added.size, 'No se generó la extensión OSM');

const sectors = [...index.sectors, ...extension];
const regions = new Map();
const extent = sectors.map(({ bounds }) => bounds).reduce(union);
for (const { id, bounds } of sectors) {
  const [col, row] = id.split(':').at(-1).split('/').map(Number);
  assert.ok(Number.isInteger(col) && Number.isInteger(row));
  const key = Math.floor(col / 4) + '/' + Math.floor(row / 4);
  const region = regions.get(key) ?? { id: key, bounds, sectors: [] };
  region.bounds = union(region.bounds, bounds);
  region.sectors.push(id);
  regions.set(key, region);
}

// Reuse every boundary sample of the surveyed mesh. Beyond its rectangle the skirt
// extends the nearest surveyed height and provides an explicitly approximate surface.
function axisSamples(start, end, minimum, maximum) {
  const values = Array.from({ length: terrain.size }, (_, index) => start + (end - start) * index / (terrain.size - 1));
  for (let offset = start - 100; offset > minimum; offset -= 100) values.push(offset);
  for (let offset = end + 100; offset < maximum; offset += 100) values.push(offset);
  values.push(Math.min(start - 1, minimum), Math.max(end + 1, maximum));
  return values.sort((a, b) => a - b);
}
const xx = axisSamples(west, east, extent[0][0] - 80, extent[1][0] + 80);
const zz = axisSamples(north, south, extent[0][2] - 80, extent[1][2] + 80);
const ground = { positions: [], normals: [], colors: [] };
const earth = new Color('#a99881').toArray();
function groundVertex(x, z) {
  ground.positions.push(Math.fround(x), Math.fround(heightAt(x, z) - 0.08), Math.fround(z));
  const dx = (heightAt(x + 1, z) - heightAt(x - 1, z)) / 2;
  const dz = (heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
  const length = Math.hypot(dx, 1, dz);
  ground.normals.push(-dx / length, 1 / length, -dz / length);
  ground.colors.push(...earth);
}
for (let i = 0; i < xx.length - 1; i++) for (let j = 0; j < zz.length - 1; j++) {
  const [x0, x1] = [xx[i], xx[i + 1]], [z0, z1] = [zz[j], zz[j + 1]];
  if ((x0 + x1) / 2 > west && (x0 + x1) / 2 < east && (z0 + z1) / 2 > north && (z0 + z1) / 2 < south) continue;
  groundVertex(x0, z0); groundVertex(x1, z1); groundVertex(x1, z0);
  groundVertex(x0, z0); groundVertex(x0, z1); groundVertex(x1, z1);
}
const surface = 'territory-ground.glb';
const groundAsset = viewGLB(ground, 'Santiago Next · Terreno extrapolado');
await writeFile(join(output, surface), groundAsset.bytes);
const territory = {
  version: 1, extent, regions: [...regions.values()].sort((a, b) => a.id.localeCompare(b.id, 'en')),
  surface, terrainBounds: terrain.bounds, terrainDatum: terrain.datum, surfaceBytes: groundAsset.bytes.length,
  footprintSource: geojson.provenance, sourceBuildings: geojson.features.length,
  extension: { sectors: extension.length, buildings: added.size, skipped, triangles, bytes: extensionBytes },
};
await writeFile(join(output, 'b7-index.json'), JSON.stringify({ ...index, sectors, territory }));
console.log(JSON.stringify(territory.extension));
