import { buildChunk } from './mesh.ts';
import type { Building, Lod } from './footprints.ts';

self.onmessage = (event: MessageEvent<{ key: string; buildings: Building[]; lod: Exclude<Lod, 0> }>) => {
  const { key, buildings, lod } = event.data;
  try {
    const mesh = buildChunk(buildings, lod);
    self.postMessage({ key, mesh }, { transfer: [mesh.positions.buffer, mesh.colors.buffer, mesh.normals.buffer, mesh.uvs.buffer, mesh.fixtures.buffer] });
  } catch {
    self.postMessage({ key, failed: true });
  }
};
