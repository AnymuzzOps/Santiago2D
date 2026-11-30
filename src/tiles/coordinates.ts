type Point = { x: number; y: number };
export type TileCamera = Point & { zoom: number };
export type TileViewport = { width: number; height: number };

export function project(lng: number, lat: number): Point {
  const clamped = Math.min(85.05112878, Math.max(-85.05112878, lat));
  const radians = clamped * Math.PI / 180;
  return { x: (lng + 180) / 360, y: (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 };
}

export function zoomAt(camera: TileCamera, zoom: number, offset: Point, tileSize: number): TileCamera {
  const delta = (2 ** -camera.zoom - 2 ** -zoom) / tileSize;
  return { x: camera.x + offset.x * delta, y: camera.y + offset.y * delta, zoom };
}

export function visibleTiles(camera: TileCamera, viewport: TileViewport, tileSize: number) {
  const z = Math.round(camera.zoom);
  const count = 2 ** z;
  const size = tileSize * 2 ** (camera.zoom - z);
  const left = camera.x * count - viewport.width / (2 * size);
  const top = camera.y * count - viewport.height / (2 * size);
  const tiles = [];

  for (let x = Math.floor(left); x < Math.ceil(left + viewport.width / size); x++) {
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(count, Math.ceil(top + viewport.height / size)); y++) {
      tiles.push({ z, x: ((x % count) + count) % count, y, left: (x - left) * size, top: (y - top) * size, size });
    }
  }
  return tiles;
}

export function tileUrl(base: string, layer: string, z: number, x: number, y: number) {
  return `${base.replace(/\/$/, '')}/rendered-tiles/${layer}/${z}/${x}/${y}.webp`;
}
