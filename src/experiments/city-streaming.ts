import { Box3, Vector3, type Frustum, type OrthographicCamera } from 'three';

export const profiles = {
  bajo: { mib: 18, detail: 1.65, density: 0.8, texture: 2 },
  medio: { mib: 24, detail: 1.2, density: 1, texture: 4 },
  alto: { mib: 32, detail: 1, density: 1.25, texture: 8 },
  ultra: { mib: 48, detail: 0.8, density: 1.5, texture: 16 },
};
export type Quality = keyof typeof profiles | 'auto';
export const staging = ['Inicializando motor gráfico', 'Preparando materiales y texturas', 'Cargando terreno y calles',
  'Cargando edificios', 'Preparando vegetación', 'Optimizando escena', 'Ciudad lista'];
export type LoadState = { steps: boolean[]; loaded: number; total: number; warning?: string; reduced?: boolean };

export function sectorGrid<T extends { box: Box3 }>(sectors: T[], cell = 192) {
  const grid = new Map<string, T[]>();
  function cells(box: Box3, visit: (key: string) => void) {
    for (let x = Math.floor(box.min.x / cell); x <= Math.floor(box.max.x / cell); x++) {
      for (let z = Math.floor(box.min.z / cell); z <= Math.floor(box.max.z / cell); z++) visit(`${x}:${z}`);
    }
  }
  for (const sector of sectors) cells(sector.box, (key) => {
    const items = grid.get(key);
    if (items) items.push(sector);
    else grid.set(key, [sector]);
  });
  const query = new Box3(), corner = new Vector3();
  return (camera: OrthographicCamera, frustum: Frustum, prediction: Vector3, margin: number, target: Vector3) => {
    query.makeEmpty();
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      query.expandByPoint(corner.set(x, y, z).unproject(camera));
    }
    query.min.x += Math.min(0, prediction.x) - margin;
    query.max.x += Math.max(0, prediction.x) + margin;
    query.min.z += Math.min(0, prediction.z) - margin;
    query.max.z += Math.max(0, prediction.z) + margin;
    const candidates = new Set<T>();
    cells(query, (key) => grid.get(key)?.forEach((sector) => candidates.add(sector)));
    const visible: T[] = [], neighbors: T[] = [];
    const expanded = new Box3();
    for (const sector of candidates) {
      if (frustum.intersectsBox(sector.box)) visible.push(sector);
      else {
        expanded.copy(sector.box).expandByScalar(margin);
        expanded.min.x -= Math.max(0, prediction.x);
        expanded.max.x -= Math.min(0, prediction.x);
        expanded.min.z -= Math.max(0, prediction.z);
        expanded.max.z -= Math.min(0, prediction.z);
        if (frustum.intersectsBox(expanded)) neighbors.push(sector);
      }
    }
    const ahead = corner.copy(target).add(prediction);
    visible.sort((a, b) => a.box.distanceToPoint(target) - b.box.distanceToPoint(target));
    neighbors.sort((a, b) => a.box.distanceToPoint(ahead) - b.box.distanceToPoint(ahead));
    return { visible, neighbors };
  };
}
