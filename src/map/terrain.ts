import type { RasterDEMSourceSpecification } from 'maplibre-gl';

const url = import.meta.env.VITE_DEM_TILE_URL?.trim();
const attribution = import.meta.env.VITE_DEM_ATTRIBUTION?.trim();
const encoding = import.meta.env.VITE_DEM_ENCODING;
const tileSize = Number(import.meta.env.VITE_DEM_TILE_SIZE);
const maxzoom = Number(import.meta.env.VITE_DEM_MAX_ZOOM);

export const terrainConfig: RasterDEMSourceSpecification | undefined =
  url?.startsWith('https://') &&
  ['{z}', '{x}', '{y}'].every((token) => url.includes(token)) &&
  attribution &&
  (encoding === 'terrarium' || encoding === 'mapbox') &&
  (tileSize === 256 || tileSize === 512) &&
  Number.isInteger(maxzoom) && maxzoom >= 0 && maxzoom <= 22
    ? { type: 'raster-dem', tiles: [url], encoding, tileSize, maxzoom, attribution }
    : undefined;
