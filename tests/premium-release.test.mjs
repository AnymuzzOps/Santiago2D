import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { district } from '../src/map/premium/district.ts';
import { diagnosticsRequested } from '../src/map/premium/diagnostics.ts';
import { checkPremiumRelease } from '../scripts/check-premium-release.mjs';

function releaseFixture(dir) {
  mkdirSync(dir, { recursive: true });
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
    cells: [{ cell: '0:0', eligible: 1, meshed: 1 }],
    assets: [{ name: 'buildings.geojson', bytes: Buffer.byteLength(text), sha256 }],
  });
  file('source.json', {
    download: 'https://download.geofabrik.de/south-america/chile-latest.osm.pbf',
    license: 'ODbL-1.0', replicationTimestamp: '2026-11-30T22:00:00Z',
    pbfSha256: 'a'.repeat(64), pbfMd5: 'a'.repeat(32),
  });
  return { file, geojson, sha256 };
}

test('bundled publication binds browser evidence, inventory, GeoJSON and source provenance', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'premium-release-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { file, geojson, sha256 } = releaseFixture(dir);
  assert.equal(checkPremiumRelease(dir).sha256, sha256);
  assert.throws(() => checkPremiumRelease(dir, true), /validation.json/);
  const passed = { buildings: 1, cartography: true, dem: true, fallback: true, exclusive: true,
    functionalOk: true, visual: { ok: true, captures: { detallada: { ok: true }, cartografica: { ok: true } } } };
  const evidence = { schemaVersion: 1, geojsonSha256: sha256, functionalOk: true, visualOk: true,
    devices: { desktop: passed, mobile: passed } };
  file('validation.json', { ...evidence, visualOk: false });
  assert.throws(() => checkPremiumRelease(dir, true), /funcional y visual/);
  file('validation.json', { ...evidence, devices: { ...evidence.devices, mobile: { ...passed, dem: false } } });
  assert.throws(() => checkPremiumRelease(dir, true), /mobile/);
  file('validation.json', { ...evidence, devices: { ...evidence.devices, desktop: { ...passed, visual: { ok: true } } } });
  assert.throws(() => checkPremiumRelease(dir, true), /desktop/);
  file('validation.json', evidence);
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

test('recovers a verified artifact by run ID and never copies browser approval', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'premium-recovery-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const release = 'public/premium/r1';
  const input = join(dir, 'input');
  const output = join(dir, 'out');
  const { file, sha256 } = releaseFixture(join(input, release));
  file('validation.json', {});
  const zip = join(dir, 'data.zip');
  assert.equal(spawnSync('zip', ['-qr', zip, 'public'], { cwd: input }).status, 0);
  const digest = createHash('sha256').update(readFileSync(zip)).digest('hex');
  const metadata = { id: 23, name: 'providencia-premium-42-1', expired: false, digest: 'sha256:' + digest,
    workflow_run: { id: 42, repository_id: 7, head_repository_id: 7, head_sha: 'a'.repeat(40) } };
  writeFileSync(join(dir, 'gh'), `#!/bin/bash
case "${'${*: -1}'}" in
  */runs/42/artifacts*) printf '%s' "{\\"artifacts\\":[$METADATA]}" ;;
  */artifacts/23) printf '%s' "$METADATA" ;;
  */artifacts/23/zip) cat "$ARCHIVE" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
  const recover = (overrides = {}, record = metadata) => spawnSync(
    'bash', ['scripts/reuse-providencia-artifact.sh', output],
    { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ARCHIVE: zip,
      METADATA: JSON.stringify(record), GITHUB_REPOSITORY: 'test/repo',
      PREMIUM_RUN_ID: '42', PREMIUM_ARTIFACT_ID: '', PREMIUM_EXPECTED_SHA256: sha256, ...overrides } },
  );
  const success = recover();
  assert.equal(success.status, 0, success.stderr);
  assert.equal(checkPremiumRelease(join(output, release)).sha256, sha256);
  assert.throws(() => readFileSync(join(output, release, 'validation.json')), { code: 'ENOENT' });
  assert.equal(JSON.parse(readFileSync(join(output, 'ingestion.json'))).sourceRunId, 42);

  assert.notEqual(recover({ PREMIUM_ARTIFACT_ID: '23', PREMIUM_RUN_ID: '99' }).status, 0);
  assert.notEqual(recover({}, { ...metadata, expired: true }).status, 0);
  assert.notEqual(recover({}, { ...metadata, digest: 'sha256:' + 'a'.repeat(64) }).status, 0);
  assert.notEqual(recover({ PREMIUM_EXPECTED_SHA256: 'a'.repeat(64) }).status, 0);
});
