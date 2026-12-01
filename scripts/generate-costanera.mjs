import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { Vector2, Vector3, ShapeUtils } from 'three';
import { projectLocal } from '../src/map/urban/footprints.ts';
import { containsGroundPoint } from '../src/map/vegetation.ts';

const district = new URL('../public/premium/r1/', import.meta.url);
const data = JSON.parse(readFileSync(new URL('buildings.geojson', district)));
const tower = data.features.find(({ properties }) => properties.osm_ref === 'way/1179710949');
assert.equal(tower?.id, 2359421898);
const height = Number(tower.properties.height);
const levels = Number(tower.properties['building:levels']);
assert.equal(height, 300);
assert.equal(levels, 64);
const anchor = [-70.6067915, -33.4169269];
assert.ok(containsGroundPoint(tower.geometry, anchor));
const [ox, oz] = projectLocal(anchor);
const ring = tower.geometry.coordinates[0][0].slice(0, -1).map((point) => {
  const [x, z] = projectLocal(point);
  return [x - ox, z - oz];
});
assert.ok(ring.length >= 4);
const types = [
  { name: 'Vidrio azul gris', color: [0.13, 0.25, 0.35, 1], metallic: 0.42, roughness: 0.33, emissive: [0.025, 0.05, 0.065] },
  { name: 'Vidrio de esquinas', color: [0.19, 0.33, 0.43, 1], metallic: 0.42, roughness: 0.29, emissive: [0.028, 0.057, 0.067] },
  { name: 'Juntas claras', color: [0.43, 0.52, 0.56, 1], metallic: 0.62, roughness: 0.46 },
  { name: 'Coronación y basamento', color: [0.22, 0.24, 0.25, 1], metallic: 0.25, roughness: 0.65 },
];
const layers = types.map(() => ({ positions: [], normals: [], uvs: [] }));
const vertex = (x, z, y, scale) => [x * scale, y, z * scale];
function triangle(material, a, b, c, uv = [[0, 0], [0, 1], [1, 1]]) {
  const normal = new Vector3(...b).sub(new Vector3(...a))
    .cross(new Vector3(...c).sub(new Vector3(...a))).normalize().toArray();
  if (normal.every((n) => n === 0)) return;
  layers[material].positions.push(...a, ...b, ...c);
  layers[material].normals.push(...normal, ...normal, ...normal);
  layers[material].uvs.push(...uv.flat());
}

function band(low, high, lowerScale, upperScale, materialForEdge) {
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % ring.length];
    const a = vertex(ax, az, low, lowerScale), b = vertex(bx, bz, low, lowerScale);
    const c = vertex(bx, bz, high, upperScale), d = vertex(ax, az, high, upperScale);
    const material = materialForEdge(i);
    const columns = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 5));
    triangle(material, a, d, c, [[0, 0], [0, 1], [columns, 1]]);
    triangle(material, a, c, b, [[0, 0], [columns, 1], [columns, 0]]);
  }
}

const shaftTop = height - 17;
const shaftBottom = 8;
const scaleAt = (y) => 1 - 0.085 * (y / shaftTop) ** 2;
band(0, shaftBottom, 1, 1, () => 3);
for (let floor = 0; floor < levels; floor += 4) {
  const bottom = shaftBottom + floor / levels * (shaftTop - shaftBottom);
  const top = shaftBottom + (floor + 4) / levels * (shaftTop - shaftBottom);
  band(bottom, top - 0.24, scaleAt(bottom), scaleAt(top), (edge) => edge % 4 === 1 ? 0 : 1);
  band(top - 0.24, top, scaleAt(top), scaleAt(top), () => 2);
}
band(shaftTop, height - 6, scaleAt(shaftTop), 0.94, () => 0);
band(height - 6, height, 0.94, 0.94, (edge) => edge % 4 === 1 ? 3 : 1);
for (const [a, b, c] of ShapeUtils.triangulateShape(ring.map(([x, z]) => new Vector2(x, z)), [])) {
  triangle(3, ...[a, b, c].map((index) => vertex(...ring[index], height, 0.94)));
}

// Original tileable glazing: four floor slabs, vertical joints and reflected sky.
function glassImage() {
  const size = 64;
  const pixels = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const joint = x % 32 < 2 || y % 16 < 2;
    const sill = y % 16 > 11;
    const sky = Math.sin((x + y * 0.45) * (2 * Math.PI / size));
    const shade = Math.round(joint ? 218 : (sill ? 117 : 168) + sky * 22 + (y % 16) * 2);
    const offset = y * (1 + size * 3) + 1 + x * 3;
    pixels.set([shade - 24, shade - 7, Math.min(255, shade + 19)], offset);
  }
  function chunk(name, data) {
    const type = Buffer.from(name, 'ascii');
    let crc = -1;
    for (const byte of Buffer.concat([type, data])) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    const sizeField = Buffer.alloc(4), sum = Buffer.alloc(4);
    sizeField.writeUInt32BE(data.length);
    sum.writeUInt32BE((crc ^ -1) >>> 0);
    return Buffer.concat([sizeField, type, data, sum]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

// A single mesh with four static opaque materials and one embedded image.
const buffers = [], bufferViews = [], accessors = [];
let offset = 0;
function attribute(values, position, stride = 3) {
  const data = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => data.writeFloatLE(value, index * 4));
  const bufferView = bufferViews.length;
  bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length, target: 34962 });
  buffers.push(data);
  offset += data.length;
  const accessor = { bufferView, componentType: 5126, type: stride === 3 ? 'VEC3' : 'VEC2', count: values.length / stride };
  if (position) {
    accessor.min = [0, 1, 2].map((axis) => Math.min(...values.filter((_, i) => i % 3 === axis)));
    accessor.max = [0, 1, 2].map((axis) => Math.max(...values.filter((_, i) => i % 3 === axis)));
  }
  accessors.push(accessor);
  return accessors.length - 1;
}
const primitives = layers.map(({ positions, normals, uvs }, material) => ({
  material, attributes: { POSITION: attribute(positions, true), NORMAL: attribute(normals, false),
    ...(material < 2 ? { TEXCOORD_0: attribute(uvs, false, 2) } : {}) },
}));
const png = glassImage();
const imageView = bufferViews.length;
bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: png.length });
const padding = Buffer.alloc((4 - png.length % 4) % 4);
buffers.push(png, padding);
offset += png.length + padding.length;
const document = {
  asset: { version: '2.0', generator: 'Santiago2D', copyright: 'Santiago2D, CC BY 4.0; huella OpenStreetMap, ODbL 1.0' },
  scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: tower.properties.name }],
  meshes: [{ primitives }],
  images: [{ bufferView: imageView, mimeType: 'image/png' }], textures: [{ source: 0 }],
  materials: types.map(({ name, color, metallic, roughness, emissive }, index) => ({
    name, doubleSided: true, emissiveFactor: emissive,
    pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: metallic, roughnessFactor: roughness,
      ...(index < 2 ? { baseColorTexture: { index: 0 } } : {}) },
  })),
  buffers: [{ byteLength: offset }], bufferViews, accessors,
};
const json = Buffer.from(JSON.stringify(document));
const jsonBytes = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
const bin = Buffer.concat(buffers);
function header(...words) {
  const buffer = Buffer.alloc(words.length * 4);
  words.forEach((word, index) => buffer.writeUInt32LE(word, index * 4));
  return buffer;
}
const glb = Buffer.concat([
  header(0x46546c67, 2, 28 + jsonBytes.length + bin.length),
  header(jsonBytes.length, 0x4e4f534a), jsonBytes,
  header(bin.length, 0x004e4942), bin,
]);
writeFileSync(new URL('gran-torre-costanera.glb', district), glb);
writeFileSync(new URL('landmarks.json', district), JSON.stringify([{
  source: 'osm', id: tower.id, name: tower.properties.name, model: 'gran-torre-costanera.glb',
  bearing: 0, anchor, license: 'CC BY 4.0 · Santiago2D; huella OSM ODbL 1.0',
  reference: 'https://www.openstreetmap.org/way/1179710949', approximate: true,
}], null, 2) + '\n');
console.log(`Gran Torre Costanera · ${height} m · ${levels} pisos declarados · ${glb.length} bytes`);
