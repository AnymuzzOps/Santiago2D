type Tile = { x: number; y: number; url: string };
export type OrthoManifest = { columns: number; rows: number; tileSize: 512; tiles: Tile[] };

export function parseOrthoManifest(raw: unknown, location: string): OrthoManifest | undefined {
  if (!raw || typeof raw !== 'object') return;
  const value = raw as OrthoManifest & { projection: string; version: number };
  if (value.version !== 1 || value.projection !== 'local-orthographic' || value.tileSize !== 512
    || ![value.columns, value.rows].every((n) => Number.isInteger(n) && n >= 1 && n <= 4)
    || !Array.isArray(value.tiles) || value.tiles.length !== value.columns * value.rows) return;
  const ids = new Set<string>();
  const tiles: Tile[] = [];
  for (const tile of value.tiles) {
    if (!tile || !Number.isInteger(tile.x) || !Number.isInteger(tile.y)
      || tile.x < 0 || tile.y < 0 || tile.x >= value.columns || tile.y >= value.rows
      || typeof tile.url !== 'string' || !/^[\w-]+\.webp$/i.test(tile.url)) return;
    const key = `${tile.x}:${tile.y}`;
    if (ids.has(key)) return;
    ids.add(key);
    tiles.push({ x: tile.x, y: tile.y, url: new URL(tile.url, location).href });
  }
  return { columns: value.columns, rows: value.rows, tileSize: value.tileSize, tiles };
}
