import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { landmarkMatches, readLandmarks } from '../src/map/premium/landmarks.ts';

test('the bundled Costanera model fits the verified OSM anchor and declared height', () => {
  const directory = new URL('../public/premium/r1/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('landmarks.json', directory)));
  const [landmark] = readLandmarks(manifest, 'https://example.org/Santiago2D/premium/r1/landmarks.json');
  const geojson = JSON.parse(readFileSync(new URL('buildings.geojson', directory)));
  const feature = geojson.features.find(({ id }) => id === landmark.id);
  assert.equal(feature.properties.osm_ref, 'way/1179710949');
  assert.equal(landmarkMatches(landmark, feature, 'osm'), true);
  assert.equal(landmarkMatches(landmark, feature, 'vector'), false);
  assert.equal(landmark.approximate, true);
  const model = readFileSync(new URL(manifest[0].model, directory));
  assert.equal(model.toString('ascii', 0, 4), 'glTF');
  assert.equal(model.readUInt32LE(8), model.length);
  assert.ok(model.length < 125_000);
  const geometry = JSON.parse(model.toString('utf8', 20, 20 + model.readUInt32LE(12)));
  assert.equal(geometry.images[0].mimeType, 'image/png');
  const attributes = geometry.meshes[0].primitives.map(({ attributes }) => geometry.accessors[attributes.POSITION]);
  assert.equal(Math.max(...attributes.map(({ max }) => max[1])), Number(feature.properties.height));
});
