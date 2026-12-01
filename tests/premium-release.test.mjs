import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { district } from '../src/map/premium/district.ts';
import { diagnosticsRequested } from '../src/map/premium/diagnostics.ts';
import { checkPremiumRelease } from '../scripts/check-premium-release.mjs';

test('bundled publication binds browser evidence, inventory, GeoJSON and source provenance', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'premium-release-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value));
  const provenance = { source: 'integrity test', license: 'ODbL-1.0', snapshot: '2026-11-30' };
  const ring = [[-70.61,-33.42],[-70.609,-33.42],[-70.609,-33.419],[-70.61,-33.419],[-70.61,-33.42]];
  const geojson = {
    type: 'FeatureCollection', version: 1, coverage: district, sector: district, provenance,
    features: [{ type: 'Feature', id: 14, properties: { osm_ref: 'way/7' }, geometry: { type: 'Polygon', coordinates: [ring] } }],
  };
  const text = JSON.stringify(geojson);
  const sha256 = createHash('sha256').update(text).digest('hex');
  file('buildings.geojson', geojson);
  file('inventory.json', {
    schemaVersion: 1, provenance, coverage: district, sector: district, coverageFeatures: 1,
    districtFootprints: 1, eligible: 1, meshedOfflineLod1: 1, meshedPercent: 100,
    assets: [{ name: 'buildings.geojson', bytes: Buffer.byteLength(text), sha256 }],
  });
  file('source.json', {
    download: 'https://download.geofabrik.de/south-america/chile-latest.osm.pbf',
    license: 'ODbL-1.0', replicationTimestamp: '2026-11-30T22:00:00Z',
    pbfSha256: 'a'.repeat(64), pbfMd5: 'a'.repeat(32),
  });
  assert.equal(checkPremiumRelease(dir).sha256, sha256);
  assert.throws(() => checkPremiumRelease(dir, true), /validation.json/);
  const passed = { buildings: 1, cartography: true, dem: true, fallback: true, exclusive: true };
  file('validation.json', { schemaVersion: 1, geojsonSha256: sha256, devices: { desktop: passed, mobile: { ...passed, dem: false } } });
  assert.throws(() => checkPremiumRelease(dir, true), /mobile/);
  file('validation.json', { schemaVersion: 1, geojsonSha256: sha256, devices: { desktop: passed, mobile: passed } });
  assert.equal(checkPremiumRelease(dir, true).buildings, 1);
  geojson.features[0].properties.osm_ref = 'way/8';
  file('buildings.geojson', geojson);
  assert.throws(() => checkPremiumRelease(dir, true), /GeoJSON cambió/);
});

test('the diagnostic panel requires the exact explicit query value', () => {
  assert.equal(diagnosticsRequested(''), false);
  assert.equal(diagnosticsRequested('?diagnostico=true'), false);
  assert.equal(diagnosticsRequested('?camera=-70,-33&diagnostico=premium'), true);
});
