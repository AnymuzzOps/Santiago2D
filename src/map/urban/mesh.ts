import { Color } from 'three';
import { type Building, type Lod, type Point } from './footprints.ts';
import { atlasUv, families, materialColors } from './materials.ts';
import { roofSurface, type Vertex } from './roofs.ts';

type Buffers = { positions: Float32Array; normals: Float32Array; colors: Float32Array; uvs: Float32Array };
export type MeshChunk = Buffers & { ids: number[]; fixtures: Float32Array; millis: number };
const vertexBudget = 100_000;
const floorLimit = 24;
const area = (ring: Point[]) => ring.reduce((sum, [x, y], index) => {
  const [nx, ny] = ring[(index + 1) % ring.length];
  return sum + x * ny - nx * y;
}, 0);

export function buildChunk(buildings: Building[], lod: Exclude<Lod, 0>): MeshChunk {
  const start = performance.now();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const fixtures: number[] = [];
  const ids: number[] = [];
  const color = new Color();

  function triangle(a: Vertex, b: Vertex, c: Vertex, tint: Color, slot: number, uv: Point[], upward = false) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 0.001) return;
    const reverse = upward && ny < 0;
    const orientation = reverse ? -1 : 1;
    positions.push(...a, ...(reverse ? c : b), ...(reverse ? b : c));
    const coordinates = reverse ? [uv[0], uv[2], uv[1]] : uv;
    for (const [u, v] of coordinates) {
      normals.push(nx / length * orientation, ny / length * orientation, nz / length * orientation);
      uvs.push(...atlasUv(slot, u, v));
      colors.push(tint.r, tint.g, tint.b);
    }
  }

  for (const building of buildings) {
    const before = positions.length;
    const beforeFixtures = fixtures.length;
    const family = families[building.family];
    const wall = building.color ?? materialColors[building.facade ?? ''] ?? family.walls[Math.abs(building.id) % family.walls.length];
    const roof = materialColors[building.roofMaterial ?? ''] ?? family.roof;
    const roofSlot = building.roofMaterial === 'metal' || building.roofMaterial === 'zinc' || building.family === 'industrial' ? 8 : building.roof === 'flat' ? 9 : 7;
    const top = building.ground + building.height;
    const base = building.bottom > 0 ? building.ground + building.bottom : building.foundation - 0.25;

    for (const polygon of building.polygons) {
      const shape = roofSurface(polygon, building.roof, top, building.rise, building.orientation);
      const span = polygon[0];
      const west = Math.min(...span.map((point) => point[0])), north = Math.min(...span.map((point) => point[1]));
      const width = Math.max(...span.map((point) => point[0])) - west;
      const depth = Math.max(...span.map((point) => point[1])) - north;
      color.set(roof);
      for (const face of shape.faces) {
        const uv: Point[] = face.map(([x, , z]) => [(x - west) / width, (z - north) / depth]);
        triangle(face[0], face[1], face[2], color, roofSlot, uv, true);
      }
      color.set(wall);
      for (const face of shape.walls ?? []) {
        // Gable end walls are double-sided in the shared material.
        triangle(face[0], face[1], face[2], color, 0, [[0, 0], [0.5, 1], [1, 0]]);
      }
      const floors = lod === 1 ? 1 : Math.min(floorLimit, building.floors);
      polygon.forEach((ring, ringIndex) => {
        const aligned = (area(ring) > 0) === (ringIndex === 0) ? ring : [...ring].reverse();
        for (let edge = 0; edge < aligned.length; edge++) {
          const a = aligned[edge], b = aligned[(edge + 1) % aligned.length];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const length = Math.hypot(dx, dz);
          if (length < 0.1) continue;
          const bays = lod === 1 ? 1 : Math.max(1, Math.min(18, Math.round(length / family.bay)));
          const heightA = shape.eaves(a), heightB = shape.eaves(b);
          const point = (u: number, v: number): Vertex => [a[0] + dx * u,
            base + (heightA + (heightB - heightA) * u - base) * v, a[1] + dz * u];
          for (let bay = 0; bay < bays; bay++) for (let floor = 0; floor < floors; floor++) {
            const u = bay / bays, v = floor / floors;
            const left = point(u, v), right = point((bay + 1) / bays, v);
            const upperLeft = point(u, (floor + 1) / floors), upperRight = point((bay + 1) / bays, (floor + 1) / floors);
            const entry = ringIndex === 0 && edge === 0 && bay === 0 && floor === 0 && length > 3;
            const alternate = family.facade < 6 && Math.abs(Math.imul(building.id, 31) + edge * 17 + bay * 7) % 5 < 2;
            const panel = lod === 1 || length < 1.8 ? 0 : entry ? 10 : family.facade + (alternate ? 10 : 0);
            color.set(wall).multiplyScalar(floor === 0 && lod > 1 ? 0.86 : 1);
            triangle(left, upperLeft, upperRight, color, panel, [[0,0],[0,1],[1,1]]);
            triangle(left, upperRight, right, color, panel, [[0,0],[1,1],[1,0]]);
            if (lod !== 3 || ringIndex !== 0 || bay % 2 !== 0 || length < 3 || fixtures.length - beforeFixtures >= 7 * 40) continue;
            const balcony = building.family === 'departamentos' && floor > 0;
            const awning = building.family === 'comercio' && floor === 0;
            const sill = ['casa', 'historico'].includes(building.family);
            if (!balcony && !awning && !sill) continue;
            const center = point((bay + 0.5) / bays, awning ? (floor + 0.79) / floors : (floor + 0.18) / floors);
            const extension = balcony || awning ? 1.0 : 0.22;
            fixtures.push(center[0] + dz / length * extension / 2, center[1], center[2] - dx / length * extension / 2,
              Math.min(3.5, length / bays * 0.86), 0.19, extension, -Math.atan2(dz, dx));
            if (balcony) {
              fixtures.push(center[0] + dz / length * 0.94, center[1] + 0.65, center[2] - dx / length * 0.94,
                Math.min(3.5, length / bays * 0.86), 0.14, 0.1, -Math.atan2(dz, dx));
            }
          }
        }
      });
      if (lod === 3 && building.family === 'casa' && building.roof !== 'flat' && shape.wallTop < top && shape.faces.length) {
        const face = shape.faces[0];
        const position = [0, 1, 2].map((axis) => (face[0][axis] + face[1][axis] + face[2][axis]) / 3);
        fixtures.push(position[0], position[1] + 0.48, position[2], 0.66, 1.35, 0.55, 0);
      }
      if (lod === 3 && building.roof === 'flat' && width > 12 && depth > 12) {
        // Place rooftop equipment at the centroid of a tessellated face within the footprint.
        const face = shape.faces.find((vertices) => Math.min(...vertices.map((v, index) => Math.hypot(
          v[0] - vertices[(index + 1) % 3][0], v[2] - vertices[(index + 1) % 3][2],
        ))) > 6);
        if (face) fixtures.push((face[0][0] + face[1][0] + face[2][0]) / 3, top + 0.45,
          (face[0][2] + face[1][2] + face[2][2]) / 3, 1.1, 0.9, 1.1, 0);
      }
    }
    if (positions.length / 3 > vertexBudget) {
      positions.length = normals.length = colors.length = before;
      uvs.length = before / 3 * 2;
      fixtures.length = beforeFixtures;
      break;
    }
    if (positions.length > before) ids.push(building.id);
  }
  return {
    positions: Float32Array.from(positions), normals: Float32Array.from(normals),
    colors: Float32Array.from(colors), uvs: Float32Array.from(uvs),
    fixtures: Float32Array.from(fixtures), ids, millis: performance.now() - start,
  };
}
