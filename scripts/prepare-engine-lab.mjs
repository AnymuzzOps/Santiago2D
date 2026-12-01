import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { unlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { footprintBounds, intersection } from '../src/map/premium/district.ts';
import { projectLocal } from '../src/map/urban/footprints.ts';

const [output, workspace, environmentFile] = process.argv.slice(2);
assert.ok(output && workspace, 'Uso: prepare-engine-lab.mjs directorio-publico directorio-temporal [environment.json]');
const input = await readFile('public/premium/r1/buildings.geojson');
const sha256 = createHash('sha256').update(input).digest('hex');
assert.equal(sha256, 'c8f018724f43a82eb6349cb9287f2612402fac1b461b0cda2a9d75513211aa4c');
const data = JSON.parse(input);
const bounds = { west: -70.6106, south: -33.4218, east: -70.6040, north: -33.4147 };
const center = [-70.6072, -33.41815];
const source = {
  ...data, features: data.features.filter(({ geometry }) => {
    const footprint = footprintBounds(geometry);
    return footprint && intersection(bounds, footprint);
  }),
};
const scene = environmentFile ? JSON.parse(await readFile(environmentFile, 'utf8')) : null;
await mkdir(workspace, { recursive: true });
await mkdir(output, { recursive: true });
const extract = join(workspace, 'pilot.geojson');
await writeFile(extract, JSON.stringify(source));
function run(program, args) {
  const result = spawnSync(program, args, { stdio: 'inherit' });
  assert.equal(result.status, 0, `${program} terminó con código ${result.status}`);
}
for (const lod of [1, 2]) run(process.execPath, ['--experimental-strip-types', 'scripts/export-urban.mjs', extract,
  join(output, `lod${lod}`), String(lod), ...(environmentFile ? [environmentFile] : [])]);
const origin = projectLocal(center);
const scale = 940;
const image = join(workspace, 'pilot.png');
run('blender', ['-b', '-t', '4', '--python-exit-code', '1', '--python', 'scripts/render-urban.py', '--',
  join(output, 'lod2', 'manifest.json'), image, '--center', ...origin.map(String), '--grid', '2',
  '--scale', String(scale / 2), '--samples', '16', ...(environmentFile ? ['--environment', environmentFile, '--environment-glb', join(output, 'environment.glb')] : [])]);
for (const [z, size] of [[0, 256], [1, 512], [2, 1024]]) {
  const folder = join(output, 'iso', String(z));
  await mkdir(folder, { recursive: true });
  run('convert', [image, '-resize', `${size}x${size}`, '-crop', '256x256', '+repage', '-quality', '87', join(folder, '%d.webp')]);
}
if (scene) await writeFile(join(output, 'environment.json'), JSON.stringify(scene));
const low = JSON.parse(await readFile(join(output, 'lod1', 'manifest.json'), 'utf8'));
const high = JSON.parse(await readFile(join(output, 'lod2', 'manifest.json'), 'utf8'));
for (const [lod, manifest] of [[1, low], [2, high]]) {
  for (const chunk of manifest.chunks) {
    const file = join(output, `lod${lod}`, chunk.name);
    const contents = await readFile(file);
    const packed = gzipSync(contents, { level: 9 });
    await writeFile(file + '.gz', packed);
    await unlink(file);
    chunk.name += '.gz';
    chunk.decodedBytes = contents.length;
    chunk.transferBytes = packed.length;
  }
  await unlink(join(output, `lod${lod}`, 'manifest.json'));
  await unlink(join(output, `lod${lod}`, 'attributes.json'));
}
await writeFile(join(output, 'lab.json'), JSON.stringify({ dataSha256: sha256, bounds, center, origin, scale,
  count: source.features.length, targetHeight: scene ? scene.terrain.heights.reduce((sum, value) => sum + value, 0) / scene.terrain.heights.length * 0.5 : 0, available: { terrain: Boolean(scene?.terrain), transport: Boolean(scene?.roads?.length),
    vegetation: Boolean(scene?.trees?.length || scene?.greens?.length) },
  attribution: data.provenance, low: low.chunks, high: high.chunks }, null, 2));
