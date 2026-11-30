import type { ColorReliefLayerSpecification, HillshadeLayerSpecification, Map, RasterDEMSourceSpecification, SkySpecification } from 'maplibre-gl';

export const terrainSourceId = 'santiago-dem';
const hillshadeId = 'santiago-hillshade';
export const sunAzimuth = 315;

export const qualitySettings = {
  baja: { hillshade: false, sky: false, trees: 0, pixelRatio: 1 },
  media: { hillshade: true, sky: true, trees: 144, pixelRatio: 1.5 },
  alta: { hillshade: true, sky: true, trees: 320, pixelRatio: 2 },
};
export type Quality = keyof typeof qualitySettings;

const mapzenUrl = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const mapzenCredits = '<a href="https://registry.opendata.aws/terrain-tiles/">Mapzen Terrain Tiles</a> · SRTM/GMTED2010: USGS · ETOPO1: NOAA · <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Créditos DEM</a>';

export function resolveTerrain(env: Record<string, string | undefined>): RasterDEMSourceSpecification | undefined {
  const url = env.VITE_DEM_TILE_URL?.trim();
  if (!url) {
    return env.VITE_DEM_PROVIDER === 'mapzen'
      ? { type: 'raster-dem', tiles: [mapzenUrl], encoding: 'terrarium', tileSize: 256, maxzoom: 14, attribution: mapzenCredits }
      : undefined;
  }

  const attribution = env.VITE_DEM_ATTRIBUTION?.trim();
  const encoding = env.VITE_DEM_ENCODING || 'terrarium';
  const tileSize = Number(env.VITE_DEM_TILE_SIZE || 256);
  const maxzoom = Number(env.VITE_DEM_MAX_ZOOM || 12);
  if (!url.startsWith('https://') || !['{z}', '{x}', '{y}'].every((token) => url.includes(token))
    || !attribution || (encoding !== 'terrarium' && encoding !== 'mapbox')
    || (tileSize !== 256 && tileSize !== 512) || !Number.isInteger(maxzoom) || maxzoom < 0 || maxzoom > 22) return;
  return { type: 'raster-dem', tiles: [url], encoding, tileSize, maxzoom, attribution };
}

export function verticalScale(value: string | undefined) {
  const number = Number(value || 1);
  return Number.isFinite(number) && number >= 0.5 && number <= 1.5 ? number : 1;
}

const atmosphere: SkySpecification = {
  'sky-color': '#a8c2d3',
  'horizon-color': '#dce2dd',
  'fog-color': '#dce2dd',
  'sky-horizon-blend': 0.75,
  'horizon-fog-blend': 0.25,
  'fog-ground-blend': 0.18,
  'atmosphere-blend': 0.45,
};

const hillshade: HillshadeLayerSpecification = {
  id: hillshadeId,
  type: 'hillshade',
  source: terrainSourceId,
  paint: {
    'hillshade-illumination-anchor': 'map',
    'hillshade-illumination-direction': sunAzimuth,
    'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 16, 0.25],
    'hillshade-shadow-color': '#655e51',
    'hillshade-highlight-color': '#fff1cf',
    'hillshade-accent-color': '#59634c',
  },
};

const elevationTint: ColorReliefLayerSpecification = {
  id: 'santiago-elevation-tint',
  type: 'color-relief',
  source: terrainSourceId,
  paint: {
    'color-relief-opacity': 0.55,
    'color-relief-color': ['interpolate', ['linear'], ['elevation'],
      650, 'rgba(224,219,205,0)', 1500, '#afa68c', 2900, '#8f8d87', 4500, '#dedcd2'],
  },
};

export function applyTerrain(map: Map, source: RasterDEMSourceSpecification | undefined, quality: Quality, exaggeration: number) {
  const settings = qualitySettings[quality];
  if (source && !map.getSource(terrainSourceId)) map.addSource(terrainSourceId, source);

  if (source) {
    const current = map.getTerrain();
    if (current?.exaggeration !== exaggeration) map.setTerrain({ source: terrainSourceId, exaggeration });
  }

  if (source && settings.hillshade) {
    if (!map.getLayer(hillshadeId)) map.addLayer(hillshade, 'buildings-simplified');
  } else if (map.getLayer(hillshadeId)) {
    map.removeLayer(hillshadeId);
  }

  if (source && quality === 'alta') {
    if (!map.getLayer(elevationTint.id)) map.addLayer(elevationTint, 'water-soft-blue');
  } else if (map.getLayer(elevationTint.id)) {
    map.removeLayer(elevationTint.id);
  }

  map.setSky(source && settings.sky ? atmosphere : {});
  if (!source) {
    if (map.getTerrain()) map.setTerrain(null);
    if (map.getSource(terrainSourceId)) map.removeSource(terrainSourceId);
  }
}
