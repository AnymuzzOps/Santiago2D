import assert from 'node:assert/strict';
import test from 'node:test';
import { applyTerrain, resolveTerrain, verticalScale } from '../src/map/terrain.ts';

test('DEM stays opt-in and custom sources require a legal attribution and XYZ config', () => {
  assert.equal(resolveTerrain({}), undefined);
  const source = resolveTerrain({ VITE_DEM_PROVIDER: 'mapzen' });
  assert.equal(source.encoding, 'terrarium');
  assert.equal(source.maxzoom, 14);
  assert.match(source.attribution, /USGS/);
  assert.equal(resolveTerrain({ VITE_DEM_TILE_URL: 'https://example.com/{z}/{x}/{y}.png' }), undefined);
  assert.equal(resolveTerrain({
    VITE_DEM_TILE_URL: 'https://example.com/{z}/{x}/{y}.png', VITE_DEM_ATTRIBUTION: 'DEM propio',
  }).tileSize, 256);
  assert.equal(verticalScale('1.15'), 1.15);
  for (const invalid of ['NaN', 'Infinity', '0', '1.6', undefined]) assert.equal(verticalScale(invalid), 1);
});

test('quality changes reuse DEM and disabling removes dependent style objects in order', () => {
  const sources = new Set();
  const layers = new Set();
  const calls = [];
  let terrain = null;
  const map = {
    getSource: (id) => sources.has(id),
    addSource: (id) => { sources.add(id); calls.push('add-source'); },
    removeSource: (id) => { sources.delete(id); calls.push('remove-source'); },
    getLayer: (id) => layers.has(id),
    addLayer: ({ id }) => { layers.add(id); calls.push(id.endsWith('tint') ? 'add-tint' : 'add-shade'); },
    removeLayer: (id) => { layers.delete(id); calls.push(id.endsWith('tint') ? 'remove-tint' : 'remove-shade'); },
    getTerrain: () => terrain,
    setTerrain: (value) => { terrain = value; calls.push(value ? 'set-terrain' : 'clear-terrain'); },
    setSky: () => {},
  };
  const source = resolveTerrain({ VITE_DEM_PROVIDER: 'mapzen' });
  applyTerrain(map, source, 'media', 1);
  applyTerrain(map, source, 'baja', 1);
  applyTerrain(map, source, 'alta', 1);
  applyTerrain(map, undefined, 'alta', 1);
  assert.deepEqual(calls, [
    'add-source', 'set-terrain', 'add-shade', 'remove-shade', 'add-shade', 'add-tint',
    'remove-shade', 'remove-tint', 'clear-terrain', 'remove-source',
  ]);
});
