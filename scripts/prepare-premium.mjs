import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { containsBounds, district, footprintBounds, intersection, osmBuildingId, validBounds, validatePremiumData } from '../src/map/premium/district.ts';
import { chunkKey, pilot, projectLocal, readFootprint } from '../src/map/urban/footprints.ts';
import { buildChunk } from '../src/map/urban/mesh.ts';

const [input, output, snapshot, source, bbox, sectorBbox] = process.argv.slice(2);
function parseBounds(text, fallback) {
  if (!text) return fallback;
  const coordinates = text.split(',').map(Number);
  return Object.fromEntries(['west','south','east','north'].map((key, i) => [key, coordinates[i]]));
}
const coverage = parseBounds(bbox, pilot);
const sector = parseBounds(sectorBbox, district);
if (!input || !output || !source || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot ?? '')
  || !validBounds(coverage) || !validBounds(sector) || !containsBounds(coverage, sector)) {
  throw new Error('Uso: prepare-premium.mjs extracto.geojson salida AAAA-MM-DD fuente [bbox-cobertura] [bbox-sector]; formato oeste,sur,este,norte.');
}

const inputBytes = await readFile(input);
const collection = JSON.parse(inputBytes.toString());
if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new Error('Se requiere GeoJSON FeatureCollection.');
const tags = ['name', 'building', 'building:use', 'building:levels', 'building:material', 'building:colour',
  'height', 'min_height', 'roof:shape', 'roof:height', 'roof:direction', 'roof:material', 'historic'];
const features = new Map();
const rejects = { invalidId: 0, invalidGeometry: 0, duplicate: 0 };
for (const feature of collection.features) {
  const properties = feature?.properties;
  if (!properties?.building || properties.building === 'no' || properties.location === 'underground') continue;
  const bounds = footprintBounds(feature.geometry);
  if (!bounds) { rejects.invalidGeometry++; continue; }
  if (!intersection(coverage, bounds)) continue;
  const id = osmBuildingId(feature.id);
  if (!id) { rejects.invalidId++; continue; }
  if (features.has(id)) { rejects.duplicate++; continue; }
  features.set(id, {
    type: 'Feature', id, geometry: feature.geometry,
    properties: {
      ...Object.fromEntries(tags.filter((tag) => ['string', 'number'].includes(typeof properties[tag])).map((tag) => [tag, properties[tag]])),
      osm_ref: `${id % 2 ? 'relation' : 'way'}/${Math.floor(id / 2)}`,
    },
  });
}
const data = validatePremiumData({
  type: 'FeatureCollection', version: 1, coverage, sector,
  provenance: { source, license: 'ODbL-1.0', snapshot, inputSha256: createHash('sha256').update(inputBytes).digest('hex') },
  features: [...features.values()].sort((a,b) => a.id - b.id),
});
if (!data || rejects.invalidId) throw new Error('El extracto no es publicable. Exporta polígonos completos con osmium --add-unique-id=type_id y revisa el límite de 10.000 entidades.');

const cells = new Map();
const heights = {};
let total = 0;
let eligible = 0;
for (const feature of data.features) {
  const bounds = footprintBounds(feature.geometry);
  const center = [(bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2];
  if (!containsBounds(sector, { west: center[0], east: center[0], south: center[1], north: center[1] })) continue;
  total++;
  const entry = readFootprint(feature);
  if (!entry) continue;
  eligible++;
  heights[entry.building.heightOrigin] = (heights[entry.building.heightOrigin] ?? 0) + 1;
  const key = chunkKey(projectLocal(center));
  const cell = cells.get(key) ?? [];
  cell.push(entry.building);
  cells.set(key, cell);
}

const cellStats = [];
for (const [key, buildings] of cells) {
  let meshed = 0;
  let vertices = 0;
  let millis = 0;
  // Subdivide independently of the GPU budget. Report every building that actually tessellates.
  for (let i = 0; i < buildings.length; i += 24) {
    const chunk = buildChunk(buildings.slice(i, i + 24), 1);
    meshed += chunk.ids.length;
    vertices += chunk.positions.length / 3;
    millis += chunk.millis;

  }
  cellStats.push({ cell: key, eligible: buildings.length, meshed, vertices, millis: Math.round(millis) });
}
const meshed = cellStats.reduce((n, cell) => n + cell.meshed, 0);
const assets = JSON.stringify(data);
const report = {
  schemaVersion: 1, sector, coverage, provenance: data.provenance, coverageFeatures: data.features.length,
  districtFootprints: total, eligible, meshedOfflineLod1: meshed, meshedPercent: total ? 100 * meshed / total : null,
  heightProvenance: heights, invalidOrDuplicate: rejects, assets: [{ name: 'buildings.geojson', bytes: Buffer.byteLength(assets),
    sha256: createHash('sha256').update(assets).digest('hex') }], cells: cellStats,
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'buildings.geojson'), assets);
await writeFile(join(output, 'inventory.json'), JSON.stringify(report, null, 2));
console.log(`Distrito: ${meshed}/${total} huellas teseladas; ${cells.size} celdas. Revisa el inventario antes de publicar.`);
