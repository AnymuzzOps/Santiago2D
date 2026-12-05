import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkKey, chooseLod, groundFootprint, origin, projectedLod, projectLocal, readFootprint } from '../src/map/urban/footprints.ts';
import { roofSurface } from '../src/map/urban/roofs.ts';
import { buildChunk } from '../src/map/urban/mesh.ts';
import { ChunkCache } from '../src/map/urban/cache.ts';
import { atlasSize, makeAtlas } from '../src/map/urban/materials.ts';

const point = [origin[0] + 0.001, origin[1] - 0.001];
const ring = [[0,0],[0.00018,0],[0.00018,0.0001],[0,0.0001],[0,0]].map(([x,y]) => [point[0]+x,point[1]+y]);
const feature = (properties = {}) => ({ type: 'Feature', id: 340, properties, geometry: { type: 'Polygon', coordinates: [ring] } });

test('Mercator local meters, stable cells, and recoverable height provenance', () => {
  assert.deepEqual(projectLocal(origin), [0,0]);
  const [east, south] = projectLocal(point);
  assert.ok(east > 90 && east < 95 && south > 110 && south < 112);
  assert.equal(chunkKey([179, -1]), '0/-1');
  const explicit = readFootprint(feature({ height: '60 ft', 'building:levels': '4', building: 'office' }));
  assert.equal(explicit.building.height, 18.288);
  assert.equal(explicit.building.heightOrigin, 'registrada');
  assert.equal(explicit.building.family, 'comercio');
  assert.equal(readFootprint(feature({ render_height: 9 })).building.heightOrigin, 'proveedor');
  assert.equal(readFootprint(feature({})).building.heightOrigin, 'estimada');
  assert.equal(readFootprint(feature({ hide_3d: true })), undefined);
  assert.equal(readFootprint({ ...feature(), id: undefined }), undefined);
  assert.equal(readFootprint(feature(), {}, 0)?.building.id, 340);
});

test('roofs honor irregular rings, holes, terrace fallback and orientation', () => {
  const rectangle = [[0,0],[16,0],[16,8],[0,8]];
  const hole = [[3,2],[9,2],[9,6],[3,6]];
  for (const shape of ['gabled','hipped','pyramidal','skillion','shed']) {
    const roof = roofSurface([rectangle], shape, 20, 3);
    assert.equal(Math.max(...roof.faces.flat().map((vertex) => vertex[1])), 20);
    assert.equal(roof.wallTop, 17);
  }
  const gabled = roofSurface([rectangle], 'gabled', 20, 3, Math.PI / 2);
  assert.ok(gabled.walls.every((face) => face[0][2] === face[1][2]));
  const courtyard = roofSurface([rectangle,hole], 'hipped', 20, 3);
  const surface = courtyard.faces.reduce((sum, [a,b,c]) => sum + Math.abs((b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]))/2, 0);
  assert.equal(surface, 128 - 24);
  assert.equal(courtyard.wallTop, 20);
});

test('details batch geometry and DEM anchors fill the downhill foundation', () => {
  const entry = readFootprint(feature({ height: '18', building: 'apartments' }));
  const grounded = groundFootprint(entry, ([lng]) => lng > entry.center[0] ? 531.1 : 526);
  assert.equal(grounded.foundation, 526);
  assert.equal(grounded.ground, 531);
  const simple = buildChunk([grounded], 1);
  const material = buildChunk([grounded], 2);
  const close = buildChunk([grounded], 3);
  assert.deepEqual(close.ids, [340]);
  assert.ok(material.positions.length > simple.positions.length);
  assert.equal(material.fixtures.length, 0);
  assert.ok(close.fixtures.length > 0);
  assert.ok(close.positions.every(Number.isFinite));
  const elevations = Array.from(close.positions).filter((_, i) => i % 3 === 1);
  assert.equal(Math.min(...elevations), 525.75);
  assert.equal(Math.max(...elevations), 549);
  assert.equal(makeAtlas().length, atlasSize ** 2 * 4);
});

test('LOD hysteresis and quality limits retain the current representation near thresholds', () => {
  assert.equal(chooseLod(15.49, 'alta'), 0);
  assert.equal(chooseLod(15.49, 'alta', 1), 1);
  assert.equal(chooseLod(18, 'baja'), 1);
  assert.equal(chooseLod(18, 'media'), 2);
  assert.equal(chooseLod(18, 'alta'), 3);
  assert.equal(chooseLod(14, 'alta', 3), 0);
});

test('chunk eviction honors resident geometry and releases buffers exactly once', () => {
  const released = [];
  const cache = new ChunkCache(2, (chunk) => released.push(chunk));
  cache.put('a', 'mesh A', new Set());
  cache.put('b', 'mesh B', new Set());
  cache.put('c', 'mesh C', new Set(['a','c']));
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 'mesh A');
  cache.clear();
  assert.deepEqual(released, ['mesh B','mesh C','mesh A']);
});

test('projected detail is capped by quality and has separate enter and exit thresholds', () => {
  assert.equal(projectedLod(100, 'baja', 3), 1);
  assert.equal(projectedLod(100, 'media', 3), 2);
  assert.equal(projectedLod(12, 'media', 1), 1);
  assert.equal(projectedLod(12, 'media', 2), 2);
  assert.equal(projectedLod(83, 'alta', 2), 3);
  assert.equal(projectedLod(63, 'alta', 3), 3);
  assert.equal(projectedLod(61, 'alta', 3), 2);
});
