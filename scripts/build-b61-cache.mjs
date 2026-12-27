import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../dist/', import.meta.url);
const files = {};
for (const [folder, pattern] of [
  ['assets/', /^(city-engine-|City-|NextCity-|drive-car-|three-|GLTFLoader-|geometry-memory-|basis_transcoder-|lab-)/],
  ['experimentos/ciudad/', /\.(glb|ktx2)$|^(?:b7-)?index\.json$/],
  ['experimentos/providencia/', /^environment\.(glb|json)$/],
]) {
  for (const name of (await readdir(new URL(folder, root))).sort()) {
    if (!pattern.test(name)) continue;
    const path = folder + name;
    const content = await readFile(new URL(path, root));
    files[path] = [content.byteLength, createHash('sha256').update(content).digest('hex')];
  }
}
const worker = await readFile(new URL('./b61-worker.js', import.meta.url), 'utf8');
const version = createHash('sha256').update(JSON.stringify(files)).update(worker).digest('hex').slice(0, 16);
await writeFile(new URL('b61-cache.js', root), `const version = ${JSON.stringify(version)};\nconst files = ${JSON.stringify(files)};\n${worker}`);
