import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { containsBounds, district, validatePremiumData } from '../src/map/premium/district.ts';

export function checkPremiumRelease(directory, requireBrowser = false) {
  const filename = join(directory, 'buildings.geojson');
  const bytes = statSync(filename).size;
  assert.ok(bytes > 0 && bytes <= 12_000_000, 'GeoJSON excede el límite de 12 MB o está vacío');
  const content = readFileSync(filename);
  const data = validatePremiumData(JSON.parse(content));
  assert.ok(data && data.sector && containsBounds(data.coverage, district), 'GeoJSON o cobertura inválidos');
  const inventory = JSON.parse(readFileSync(join(directory, 'inventory.json'), 'utf8'));
  const sha256 = createHash('sha256').update(content).digest('hex');
  const asset = inventory.assets?.find(({ name }) => name === 'buildings.geojson');
  assert.equal(inventory.schemaVersion, 1);
  assert.deepEqual(inventory.provenance, data.provenance);
  assert.deepEqual(inventory.coverage, data.coverage);
  assert.deepEqual(inventory.sector, data.sector);
  assert.equal(inventory.coverageFeatures, data.features.length);
  assert.equal(asset?.sha256, sha256, 'El GeoJSON cambió con respecto al inventario');
  assert.equal(asset?.bytes, bytes);
  assert.ok(Number.isInteger(inventory.districtFootprints) && inventory.districtFootprints > 0 && inventory.districtFootprints <= data.features.length);
  assert.ok(Number.isInteger(inventory.eligible) && Number.isInteger(inventory.meshedOfflineLod1)
    && inventory.meshedOfflineLod1 > 0 && inventory.meshedOfflineLod1 <= inventory.eligible && inventory.eligible <= inventory.districtFootprints);
  assert.equal(inventory.meshedPercent, 100 * inventory.meshedOfflineLod1 / inventory.districtFootprints);
  assert.ok(Array.isArray(inventory.cells) && inventory.cells.length > 0, 'Inventario sin celdas');
  const cellIds = new Set();
  let eligible = 0;
  let meshed = 0;
  for (const cell of inventory.cells) {
    assert.ok(typeof cell.cell === 'string' && cell.cell.length > 0 && !cellIds.has(cell.cell), 'Celda inválida o duplicada');
    assert.ok(Number.isSafeInteger(cell.eligible) && cell.eligible > 0
      && Number.isSafeInteger(cell.meshed) && cell.meshed >= 0 && cell.meshed <= cell.eligible,
      'Conteos de celda inválidos');
    cellIds.add(cell.cell);
    eligible += cell.eligible;
    meshed += cell.meshed;
  }
  assert.equal(eligible, inventory.eligible);
  assert.equal(meshed, inventory.meshedOfflineLod1);
  for (const feature of data.features) {
    const id = feature.id;
    assert.ok(id >= 2 && feature.properties?.osm_ref === `${id % 2 ? 'relation' : 'way'}/${Math.floor(id / 2)}`,
      'ID OSM inválido o discordante');
  }
  const source = JSON.parse(readFileSync(join(directory, 'source.json'), 'utf8'));
  assert.equal(source.download, 'https://download.geofabrik.de/south-america/chile-latest.osm.pbf');
  assert.equal(source.license, data.provenance.license);
  assert.match(source.pbfSha256, /^[0-9a-f]{64}$/i);
  assert.match(source.pbfMd5, /^[0-9a-f]{32}$/i);
  assert.ok(Number.isFinite(Date.parse(source.replicationTimestamp)));
  assert.equal(source.replicationTimestamp.slice(0, 10), data.provenance.snapshot);
  if (requireBrowser) {
    const evidence = JSON.parse(readFileSync(join(directory, 'validation.json'), 'utf8'));
    assert.equal(evidence.schemaVersion, 1);
    assert.equal(evidence.geojsonSha256, sha256, 'La evidencia de navegador corresponde a otro GeoJSON');
    assert.ok(evidence.functionalOk === true && evidence.visualOk === true,
      'La evidencia debe aprobar la validación funcional y visual');
    for (const device of ['desktop', 'mobile']) {
      const result = evidence.devices?.[device];
      assert.ok(result?.buildings > 0 && result.cartography === true && result.dem === true
        && result.fallback === true && result.exclusive === true && result.functionalOk === true
        && result.visual?.ok === true && result.visual.captures?.detallada?.ok === true
        && result.visual.captures?.cartografica?.ok === true,
        `Validación de navegador incompleta en ${device}`);
    }
  }
  return { sha256, bytes, buildings: data.features.length, inventory };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const report = checkPremiumRelease(process.argv[2] ?? 'public/premium/r1', process.argv.includes('--require-browser'));
  console.log(`Integridad verificada · ${report.buildings} huellas · ${report.bytes} bytes · SHA-256 ${report.sha256}`);
}
