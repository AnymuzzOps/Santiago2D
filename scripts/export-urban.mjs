import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, Group, InstancedMesh, Mesh, MeshStandardMaterial, Object3D } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { chunkKey, groundFootprint, origin, projectLocal, readFootprint } from '../src/map/urban/footprints.ts';
import { buildChunk } from '../src/map/urban/mesh.ts';
import { atlasSize, makeAtlas } from '../src/map/urban/materials.ts';

const [input, directory, rawLod = '2', environmentFile] = process.argv.slice(2);
const lod = Number(rawLod);
if (!input || !directory || ![1, 2, 3].includes(lod)) {
  throw new Error('Uso: node --experimental-strip-types scripts/export-urban.mjs fuente.geojson destino [1|2|3]');
}
const { features, provenance } = JSON.parse(await readFile(input, 'utf8'));
if (!Array.isArray(features) || typeof provenance?.license !== 'string' || typeof provenance?.source !== 'string') {
  throw new Error('Se requiere FeatureCollection con provenance.source y provenance.license.');
}
const terrain = environmentFile ? JSON.parse(await readFile(environmentFile, 'utf8')).terrain : null;
function heightAt(point) {
  const [x, z] = projectLocal(point);
  const [west, north, east, south] = terrain.bounds;
  const edge = terrain.size - 1;
  const gx = Math.max(0, Math.min(edge, (x - west) / (east - west) * edge));
  const gz = Math.max(0, Math.min(edge, (z - north) / (south - north) * edge));
  const column = Math.min(edge - 1, Math.floor(gx)), row = Math.min(edge - 1, Math.floor(gz));
  const u = gx - column, v = gz - row;
  const at = row * terrain.size + column;
  const h = terrain.heights;
  return ((1 - u) * h[at] + u * h[at + 1]) * (1 - v)
    + ((1 - u) * h[at + terrain.size] + u * h[at + terrain.size + 1]) * v;
}
const cells = new Map();
const attributes = {};
const seen = new Set();
for (const feature of features) {
  const entry = readFootprint(feature);
  if (!entry || seen.has(entry.building.id)) continue;
  seen.add(entry.building.id);
  const key = chunkKey(projectLocal(entry.center));
  const list = cells.get(key) ?? [];
  list.push(terrain ? groundFootprint(entry, heightAt) : entry.building);
  cells.set(key, list);
  if (feature.properties?.matched_vector_id === entry.building.id) {
    const tags = ['height', 'min_height', 'building', 'building:levels', 'historic', 'roof:shape',
      'roof:height', 'roof:direction', 'roof:material', 'building:material', 'building:colour', 'building:use'];
    attributes[entry.building.id] = Object.fromEntries(tags.filter((tag) => feature.properties[tag] !== undefined)
      .map((tag) => [tag, feature.properties[tag]]));
  }
}
if (!cells.size) throw new Error('El GeoJSON no contiene huellas válidas con ID numérico.');

globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};

const uint = (value) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value >>> 0);
  return bytes;
};
function pngChunk(name, data) {
  const bytes = Buffer.concat([Buffer.from(name), data]);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return Buffer.concat([uint(data.length), bytes, uint(~crc)]);
}
function pngAtlas() {
  const pixels = makeAtlas();
  const row = atlasSize * 4;
  const scanlines = Buffer.alloc((row + 1) * atlasSize);
  for (let y = 0; y < atlasSize; y++) {
    scanlines.set(pixels.subarray(y * row, (y + 1) * row), y * (row + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    pngChunk('IHDR', Buffer.concat([uint(atlasSize),uint(atlasSize),Buffer.from([8,6,0,0,0])])),
    pngChunk('IDAT', deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const atlas = pngAtlas();
const align = (length) => Math.ceil(length / 4) * 4;
function attachAtlas(raw) {
  const glb = Buffer.from(raw);
  const jsonLength = glb.readUInt32LE(12);
  const document = JSON.parse(glb.subarray(20, 20 + jsonLength).toString());
  const binaryOffset = 28 + jsonLength;
  const binary = Buffer.alloc(align(glb.length - binaryOffset + atlas.length));
  glb.copy(binary, 0, binaryOffset);
  const imageOffset = glb.length - binaryOffset;
  atlas.copy(binary, imageOffset);
  document.buffers[0].byteLength = binary.length;
  document.images = [{ bufferView: document.bufferViews.length, mimeType: 'image/png' }];
  document.bufferViews.push({ buffer: 0, byteOffset: imageOffset, byteLength: atlas.length });
  document.textures = [{ source: 0 }];
  const facade = document.materials.find((material) => material.name === 'Atlas Santiago2D');
  facade.pbrMetallicRoughness.baseColorTexture = { index: 0 };
  const json = Buffer.from(JSON.stringify(document));
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + align(json.length) + binary.length, 8);
  header.writeUInt32LE(align(json.length), 12);
  header.write('JSON', 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binary.length);
  binHeader.write('BIN', 4);
  return Buffer.concat([header, json, Buffer.alloc(align(json.length) - json.length, 0x20), binHeader, binary]);
}

await mkdir(directory, { recursive: true });
const chunks = [];
for (const [cell, list] of cells) {
  // Subdivide busy cells into bounded batches. CPU/GPU coordinates match the viewer.
  for (let offset = 0; offset < list.length;) {
    const subset = list.slice(offset, offset + 32);
    const result = buildChunk(subset, lod);
    if (!result.ids.length) throw new Error(`No se pudo teselar la celda ${cell} desde el registro ${offset}.`);
    const buffer = new BufferGeometry();
    buffer.setAttribute('position', new BufferAttribute(result.positions, 3));
    buffer.setAttribute('normal', new BufferAttribute(result.normals, 3));
    buffer.setAttribute('color', new BufferAttribute(result.colors, 3));
    buffer.setAttribute('uv', new BufferAttribute(result.uvs, 2));
    const group = new Group();
    group.add(new Mesh(buffer, new MeshStandardMaterial({ name: 'Atlas Santiago2D', side: DoubleSide, vertexColors: true, roughness: 0.75 })));
    if (result.fixtures.length) {
      const fixtures = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial({ color:'#c6b7a4' }), result.fixtures.length / 7);
      const transform = new Object3D();
      for (let i = 0; i < result.fixtures.length; i += 7) {
        transform.position.fromArray(result.fixtures, i);
        transform.scale.fromArray(result.fixtures, i + 3);
        transform.rotation.y = result.fixtures[i + 6];
        transform.updateMatrix();
        fixtures.setMatrixAt(i / 7, transform.matrix);
      }
      group.add(fixtures);
    }
    const name = `chunk-${cell.replace('/', '_')}-${offset}.glb`;
    const exported = await new GLTFExporter().parseAsync(group, { binary: true });
    await writeFile(join(directory, name), attachAtlas(exported));
    const minimum = [Infinity, Infinity, Infinity];
    const maximum = [-Infinity, -Infinity, -Infinity];
    result.positions.forEach((value, index) => {
      const axis = index % 3;
      minimum[axis] = Math.min(minimum[axis], value - 4);
      maximum[axis] = Math.max(maximum[axis], value + 4);
    });
    chunks.push({ cell, name, bounds: [minimum, maximum], buildings: result.ids.length, triangles: result.positions.length / 9 });
    offset += result.ids.length;
  }
}
await writeFile(join(directory, 'manifest.json'), JSON.stringify({
  origin, units: 'meters', axes: ['east', 'up', 'south'], projection: 'Mercator scaled at origin',
  terrain: terrain ? 'Mapzen Terrarium DEM' : 'flat', lod, provenance, chunks,
}, null, 2));
await writeFile(join(directory, 'attributes.json'), JSON.stringify(attributes));
console.log(`${seen.size} huellas en ${chunks.length} GLB`);
