import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { district, footprintBounds, intersection } from '../src/map/premium/district.ts';
import { readFootprint } from '../src/map/urban/footprints.ts';
import { project } from '../src/tiles/coordinates.ts';

const file = process.argv[2] ?? 'inventory-stadia.json';
const folder = process.env.SANTIAGO_MVT_ROOT;
const pages = 'https://anymuzzops.github.io';
const tilejsonUrl = new URL(process.env.SANTIAGO_TILEJSON ?? 'https://tiles.stadiamaps.com/data/openmaptiles.json');
const key = process.env.SANTIAGO_STADIA_KEY;
if (key && tilejsonUrl.hostname === 'tiles.stadiamaps.com') tilejsonUrl.searchParams.set('api_key', key);

function fetchBytes(url) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Esquema no permitido');
  // curl inherits the configured proxy and TLS trust. URLs with keys are passed via stdin.
  const result = spawnSync('curl', ['--silent','--fail','--location','--proto-redir','=https,http','--max-time','20','--compressed','--config','-'], {
    input: `url = ${JSON.stringify(url.href)}\nheader = ${JSON.stringify(`Origin: ${pages}`)}\nreferer = ${JSON.stringify(`${pages}/Santiago2D/`)}\n`,
    maxBuffer: 12 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`curl ${result.status ?? 'no ejecutado'}`);
  return result.stdout;
}

let metadata;
const errors = [];
if (!folder && !process.env.SANTIAGO_XYZ) {
  try { metadata = JSON.parse(fetchBytes(tilejsonUrl)); }
  catch (error) { errors.push({ stage: 'tilejson', failure: error.message.startsWith('curl ') ? error.message : 'TileJSON inválido' }); }
}

const zoom = 14;
const template = process.env.SANTIAGO_XYZ ?? metadata?.tiles?.[0];
const attributes = {};
const heights = {};
const ids = new Map();
let observations = 0;
let clipped = 0;
let idless = 0;
let idlessLikelyClipped = 0;
const tiles = [];
const northwest = project(district.west, district.north);
const southeast = project(district.east, district.south);
for (let x = Math.floor(northwest.x * 2 ** zoom); x <= Math.floor(southeast.x * 2 ** zoom) && (folder || template); x++) {
  for (let y = Math.floor(northwest.y * 2 ** zoom); y <= Math.floor(southeast.y * 2 ** zoom); y++) {
    const tile = { z: zoom, x, y, buildingObservations: 0, likelyClipped: 0 };
    try {
      const bytes = folder ? await readFile(join(folder, String(zoom), String(x), `${y}.pbf`))
        : fetchBytes(new URL(template.replace('{z}', zoom).replace('{x}', x).replace('{y}', y), tilejsonUrl));
      const layer = new VectorTile(new PbfReader(bytes)).layers.building;
      tile.layerPresent = Boolean(layer);
      if (layer) for (let i = 0; i < layer.length; i++) {
        const mvt = layer.feature(i);
        if (mvt.type !== 3) continue;
        const feature = mvt.toGeoJSON(x, y, zoom);
        const bounds = footprintBounds(feature.geometry);
        // Count observations intersecting the district, not every building in edge tiles.
        if (!bounds || !intersection(bounds, district)) continue;
        observations++;
        tile.buildingObservations++;
        for (const [name, value] of Object.entries(feature.properties)) {
          const counts = attributes[name] ??= {};
          counts[typeof value] = (counts[typeof value] ?? 0) + 1;
        }
        const nearEdge = mvt.loadGeometry().some((ring) => ring.some(({x,y}) =>
          x <= 2 || y <= 2 || x >= layer.extent - 2 || y >= layer.extent - 2));
        if (nearEdge) { clipped++; tile.likelyClipped++; }
        if (!Number.isSafeInteger(feature.id)) {
          idless++;
          if (nearEdge) idlessLikelyClipped++;
          continue;
        }
        const entry = !nearEdge && readFootprint(feature, {}, zoom);
        const previous = ids.get(feature.id) ?? { observations: 0, clipped: 0, eligible: false };
        previous.observations++;
        if (nearEdge) previous.clipped++;
        if (entry) {
          previous.eligible = true;
          previous.heightOrigin = entry.building.heightOrigin;
        }
        ids.set(feature.id, previous);
      }
      tiles.push(tile);
    } catch (error) {
      errors.push({ stage: 'mvt', z: zoom, x, y, failure: error.message.startsWith('curl ') ? error.message : 'Lectura o MVT inválido' });
    }
  }
}
if (!folder && !template && !errors.length) errors.push({ stage: 'tilejson', failure: 'Plantilla XYZ ausente' });
const eligible = [...ids.values()].filter((record) => record.eligible);
for (const item of eligible) heights[item.heightOrigin] = (heights[item.heightOrigin] ?? 0) + 1;
const complete = errors.length === 0 && tiles.length > 0;
const report = {
  checkedAt: new Date().toISOString(), district, z: zoom, source: folder ? 'MVT local' : tilejsonUrl.hostname,
  state: complete ? 'medido' : 'incompleto', tiles, errors,
  attributes, declaredBuildingFields: metadata?.vector_layers?.find((layer) => layer.id === 'building')?.fields ?? null,
  observations: tiles.length ? observations : null, observationsWithoutId: tiles.length ? idless : null,
  likelyClippedObservations: tiles.length ? clipped : null, likelyClippedWithoutId: tiles.length ? idlessLikelyClipped : null,
  uniqueNumericIds: tiles.length ? ids.size : null, eligibleNumericIds: tiles.length ? eligible.length : null,
  eligiblePercentOfIdentified: complete && ids.size ? 100 * eligible.length / ids.size : null,
  duplicateIdObservations: tiles.length ? [...ids.values()].reduce((sum, record) => sum + record.observations - 1, 0) : null,
  heightProvenanceOfEligible: heights,
};
await mkdir(dirname(file), { recursive: true });
await writeFile(file, JSON.stringify(report, null, 2));
console.log(`Auditoría ${report.state}: ${tiles.length} tiles leídos, ${errors.length} fallos; ${file}`);
if (!complete) process.exitCode = 1;
