import assert from 'node:assert/strict';
import test from 'node:test';
import { containsGroundPoint, plantedGrid, registeredTrees, treeGeometry } from '../src/map/vegetation.ts';

test('planted cells remain deterministic after a nearby camera move', () => {
  const initial = plantedGrid([-70.61, -33.42], 35, 4).map((point) => JSON.stringify(point));
  const next = new Set(plantedGrid([-70.6097, -33.42], 35, 4).map((point) => JSON.stringify(point)));
  assert.equal(initial.length, 81);
  assert.ok(initial.filter((point) => next.has(point)).length >= 63);
});

test('registered trees and planted trees are differentiated and geometry has closed rings', () => {
  const point = [-70.61, -33.42];
  const features = [
    { geometry: { type: 'Point', coordinates: point }, properties: { natural: 'tree' } },
    { geometry: { type: 'Point', coordinates: point }, properties: { natural: 'rock' } },
    { geometry: { type: 'Point' }, properties: { natural: 'tree' } },
  ];
  assert.deepEqual(registeredTrees({ features }), [point]);
  const geometry = treeGeometry(point, 'registrado');
  assert.equal(geometry.filter(({ properties }) => properties.part === 'copa').length, 3);
  const crowns = geometry.filter(({ properties }) => properties.part === 'copa');
  for (let i = 1; i < crowns.length; i++) {
    assert.equal(crowns[i - 1].properties.height, crowns[i].properties.base);
  }
  assert.equal(treeGeometry(point, 'procedural')[0].properties.origin, 'procedural');
  for (const feature of geometry) {
    const [ring] = feature.geometry.coordinates;
    assert.deepEqual(ring[0], ring.at(-1));
    assert.equal(feature.properties.origin, 'registrado');
  }
});


test('planting excludes holes and recognizes multi-part park geometry', () => {
  const outer = [[0,0],[10,0],[10,10],[0,10],[0,0]];
  const hole = [[2,2],[4,2],[4,4],[2,4],[2,2]];
  const geometry = { type: 'MultiPolygon', coordinates: [[outer, hole]] };
  assert.equal(containsGroundPoint(geometry, [1,1]), true);
  assert.equal(containsGroundPoint(geometry, [3,3]), false);
  assert.equal(containsGroundPoint(geometry, [20,20]), false);
});
