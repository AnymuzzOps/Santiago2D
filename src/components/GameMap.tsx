import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { mapConfig } from '../config/mapConfig';
import { customPois, customPoiTypeLabels, type CustomPoi } from '../data/customPois';
import { createSantiagoGameStyle, makeGroundSurface, type TileSourceKind } from '../map/style';
import { DemoPixelMap } from './DemoPixelMap';
import { DioramaLayer } from './DioramaLayer';
import { ArchitectureLayer, type Representation } from './ArchitectureLayer';
import { applyTerrain, qualitySettings, resolveTerrain, terrainSourceId, verticalScale, type Quality } from '../map/terrain';
import { VegetationLayer } from './VegetationLayer';
import { MapPoiMarker, type MapPoiMarkerConstructor } from './MapPoiMarker';

import { PremiumDiagnostics } from './PremiumDiagnostics';
import { diagnosticsEnabled } from '../map/premium/diagnostics';
import { readCamera } from '../map/premium/view';

const linkedCamera = readCamera(new URLSearchParams(window.location.search).get('camera'), mapConfig.navigationBounds);
const terrainConfig = resolveTerrain(import.meta.env);
const terrainExaggeration = verticalScale(import.meta.env.VITE_DEM_EXAGGERATION);

const tileUrl = import.meta.env.VITE_TILE_URL?.trim();
const tileHost = () => {
  try { return tileUrl ? new URL(tileUrl, window.location.href).hostname : 'Sin fuente'; }
  catch { return 'Fuente inválida'; }
};
const tileAttribution = import.meta.env.VITE_TILE_ATTRIBUTION?.trim() || mapConfig.defaultAttribution;
const showManualPois = import.meta.env.VITE_ENABLE_MANUAL_POIS === 'true';
const isPoiEditorEnabled = import.meta.env.VITE_ENABLE_POI_EDITOR === 'true';
const requiredTilePlaceholders = ['{z}', '{x}', '{y}'];
type CameraPresetKey = keyof typeof mapConfig.cameraPresets;
type ViewMode = CameraPresetKey | '';

type TileSourceMode = TileSourceKind | 'empty' | 'invalid';

type PoiEditorDraft = {
  lng: number;
  lat: number;
  snippet: string;
};

const hasXyzTilePlaceholders = (url: string) =>
  requiredTilePlaceholders.every((placeholder) => url.includes(placeholder));


const formatCoordinate = (coordinate: number) => Number(coordinate.toFixed(6));

const createPoiSnippet = (lng: number, lat: number) => `{
  id: "poi-nuevo",
  type: "custom",
  name: "Nuevo lugar",
  description: "Descripción pendiente.",
  coordinates: [${formatCoordinate(lng)}, ${formatCoordinate(lat)}],
  icon: "star",
  visible: true,
}`;

const detectTileSourceMode = (url?: string): TileSourceMode => {
  if (!url) {
    return 'empty';
  }

  if (hasXyzTilePlaceholders(url)) {
    return 'xyz';
  }

  if (url.toLowerCase().includes('.json')) {
    return 'tilejson';
  }

  return 'invalid';
};

export function GameMap() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const decodedTerrainTile = useRef(false);
  const [mapInstance, setMapInstance] = useState<MapLibreMap | null>(null);
  const [markerConstructor, setMarkerConstructor] = useState<MapPoiMarkerConstructor | null>(null);
  const [hasTileError, setHasTileError] = useState(false);
  const [selectedCustomPoi, setSelectedCustomPoi] = useState<CustomPoi | null>(null);
  const [poiEditorDraft, setPoiEditorDraft] = useState<PoiEditorDraft | null>(null);
  const [view, setView] = useState<ViewMode>(linkedCamera ? '' : 'costaneraHigh');
  const [is3D, setIs3D] = useState((linkedCamera?.pitch ?? mapConfig.dioramaPitch) > 4);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [terrainError, setTerrainError] = useState(false);
  const [terrainEnabled, setTerrainEnabled] = useState(Boolean(terrainConfig));
  const [landmarkLabels, setLandmarkLabels] = useState<{ name: string; approximate: boolean; license: string }[]>([]);
  const [representation, setRepresentation] = useState<Representation>('detallada');
  const [quality, setQuality] = useState<Quality>('media');

  const tileSourceMode = detectTileSourceMode(tileUrl);
  const shouldRenderMapLibre = !mapUnavailable && (tileSourceMode === 'xyz' || tileSourceMode === 'tilejson');
  const shouldRenderDemoPixelMap = !shouldRenderMapLibre;
  const hasTileUrlFormatWarning = tileSourceMode === 'invalid';

  useEffect(() => {
    if (!shouldRenderMapLibre || !tileUrl || !mapContainerRef.current || mapRef.current) {
      return;
    }

    let isMounted = true;

    Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')])
      .then(([maplibreModule]) => {
        if (!isMounted || !mapContainerRef.current || mapRef.current) {
          return;
        }

        const maplibregl = maplibreModule;
        maplibregl.setWorkerUrl(workerUrl);
        const map = new maplibregl.Map({
          container: mapContainerRef.current,
          style: createSantiagoGameStyle(tileUrl, tileAttribution, tileSourceMode),
          center: linkedCamera?.center ?? mapConfig.initialCenter,
          zoom: linkedCamera?.zoom ?? mapConfig.initialZoom,
          minZoom: mapConfig.minZoom,
          maxZoom: mapConfig.maxZoom,
          maxBounds: mapConfig.navigationBounds,
          pitch: linkedCamera?.pitch ?? mapConfig.dioramaPitch,
          bearing: linkedCamera?.bearing ?? mapConfig.dioramaBearing,
          attributionControl: false,
          maxPitch: 65,
          renderWorldCopies: false,
          pixelRatio: Math.min(window.devicePixelRatio || 1, qualitySettings.media.pixelRatio),
          maxTileCacheSize: 96,
          maxTileCacheZoomLevels: 3,
        });
        map.on('styleimagemissing', ({ id }) => {
          const texture = makeGroundSurface(id);
          if (texture && !map.hasImage(id)) map.addImage(id, texture);
        });
        mapRef.current = map;
        const reportView = () => {
          const center = map.getCenter();
          const bounds = map.getBounds();
          map.getContainer().dispatchEvent(new CustomEvent('santiago-view', { detail: {
            bounds: { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() },
            center: [center.lng, center.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(),
          } }));
        };
        map.once('load', reportView);
        map.on('moveend', reportView);

        let vectorReady = false;
        map.on('sourcedata', (event) => {
          if (event.sourceId === terrainSourceId && event.tile?.dem) decodedTerrainTile.current = true;
          if (event.sourceId === 'santiago' && event.tile?.state === 'loaded') {
            vectorReady = true;
            setHasTileError(false);
          }
        });
        map.on('dragstart', () => setView(''));
        map.on('pitch', () => setIs3D(map.getPitch() > 4));
        map.on('error', (event: unknown) => {
          const mapError = event as { sourceId?: string; tile?: { source?: string } };
          const sourceId = mapError.sourceId ?? mapError.tile?.source;
          if ((!sourceId || sourceId === 'santiago') && !vectorReady) setHasTileError(true);
          if (sourceId === terrainSourceId) {
            setTerrainEnabled(false);
            setTerrainError(true);
          }
        });

        map.addControl(
          new maplibregl.NavigationControl({
            visualizePitch: true,
            showCompass: true,
          }),
          'top-right',
        );

        if (document.fullscreenEnabled) {
          map.addControl(new maplibregl.FullscreenControl({ container: map.getContainer().parentElement ?? map.getContainer() }), 'top-right');
        }
        map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
        map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-right');
        setMapInstance(map);
        setMarkerConstructor(() => maplibregl.Marker);
      })
      .catch(() => {
        if (isMounted) setMapUnavailable(true);
      });

    return () => {
      isMounted = false;
      setMapInstance(null);
      setMarkerConstructor(null);
      mapRef.current?.remove();
      mapRef.current = null;
      decodedTerrainTile.current = false;
    };
  }, [shouldRenderMapLibre, tileSourceMode]);

  useEffect(() => {
    if (!mapInstance) return;
    mapInstance.setPixelRatio(Math.min(window.devicePixelRatio || 1, qualitySettings[quality].pixelRatio));
    const source = terrainEnabled ? terrainConfig : undefined;
    const checkCoverage = () => {
      if (!decodedTerrainTile.current && mapInstance.getTerrain()?.source === terrainSourceId) {
        setTerrainEnabled(false);
        setTerrainError(true);
      }
    };
    const sync = () => {
      if (!source) decodedTerrainTile.current = false;
      const needsCoverageCheck = source && !decodedTerrainTile.current;
      applyTerrain(mapInstance, source, quality, terrainExaggeration);
      if (needsCoverageCheck) mapInstance.once('idle', checkCoverage);
    };
    if (mapInstance.getLayer('background-paper')) sync();
    else mapInstance.once('load', sync);
    return () => {
      mapInstance.off('load', sync);
      mapInstance.off('idle', checkCoverage);
    };
  }, [mapInstance, terrainEnabled, quality]);

  useEffect(() => {
    if (!mapInstance) return;
    const container = mapInstance.getContainer();
    const syncLabels = (event: Event) => setLandmarkLabels((event as CustomEvent<typeof landmarkLabels>).detail);
    container.addEventListener('santiago-urban-landmarks', syncLabels);
    return () => {
      container.removeEventListener('santiago-urban-landmarks', syncLabels);
      setLandmarkLabels([]);
    };
  }, [mapInstance]);

  useEffect(() => {
    if (!isPoiEditorEnabled || !shouldRenderMapLibre || !mapInstance) {
      return undefined;
    }

    const openPoiEditorDraft = (event: MapMouseEvent) => {
      const lng = formatCoordinate(event.lngLat.lng);
      const lat = formatCoordinate(event.lngLat.lat);
      setPoiEditorDraft({
        lng,
        lat,
        snippet: createPoiSnippet(lng, lat),
      });
    };

    const handleContextMenu = (event: MapMouseEvent) => {
      event.originalEvent.preventDefault();
      openPoiEditorDraft(event);
    };

    const handleAltClick = (event: MapMouseEvent) => {
      if (!event.originalEvent.altKey) {
        return;
      }

      openPoiEditorDraft(event);
    };

    mapInstance.on('contextmenu', handleContextMenu);
    mapInstance.on('click', handleAltClick);

    return () => {
      mapInstance.off('contextmenu', handleContextMenu);
      mapInstance.off('click', handleAltClick);
    };
  }, [mapInstance, shouldRenderMapLibre]);

  const visibleCustomPois = useMemo(() => customPois.filter((poi) => poi.visible), []);
  const handleSelectCustomPoi = useCallback((poi: CustomPoi) => {
    setSelectedCustomPoi(poi);
  }, []);
  const handleCopyPoiSnippet = useCallback(() => {
    if (!poiEditorDraft) {
      return;
    }

    void navigator.clipboard?.writeText(poiEditorDraft.snippet);
  }, [poiEditorDraft]);
  const handleView = (next: ViewMode) => {
    if (!next || !mapInstance) return;
    setView(next);
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1300;
    mapInstance.easeTo({ ...mapConfig.cameraPresets[next], duration });
  };

  return (
    <section className="map-card" aria-label="Mapa interactivo de Santiago2D">
      <div className="map-frame">
        {shouldRenderDemoPixelMap ? <DemoPixelMap /> : <div ref={mapContainerRef} className="game-map" />}
        <div className="map-brand">
          <h1>Santiago2D</h1>
          <span>{shouldRenderDemoPixelMap ? 'Maqueta sin cartografía' : 'Santiago de Chile'}</span>
        </div>
        {(hasTileError || mapUnavailable || hasTileUrlFormatWarning) && (
          <div className="map-notice" role="status">
            <strong>Cartografía no disponible</strong>
            {!shouldRenderDemoPixelMap && (
              <button type="button" onClick={() => setMapUnavailable(true)}>Abrir maqueta local</button>
            )}
          </div>
        )}
        {diagnosticsEnabled && <PremiumDiagnostics map={mapInstance} endpoint={tileHost()}
          mapError={hasTileError || mapUnavailable} demEnabled={terrainEnabled} demError={terrainError} />}
        {shouldRenderMapLibre && terrainError && (
          <div className="terrain-notice" role="status">Relieve no disponible</div>
        )}
        {shouldRenderMapLibre && (
          <>
            <DioramaLayer enabled={is3D && representation !== 'cartografica'} map={mapInstance} />
            <ArchitectureLayer map={mapInstance} mode={representation} quality={quality} />
            <VegetationLayer map={mapInstance} quality={quality} />
            {showManualPois && (
              <MapPoiMarker
                map={mapInstance}
                markerConstructor={markerConstructor}
                pois={visibleCustomPois}
                selectedPoiId={selectedCustomPoi?.id}
                onSelect={handleSelectCustomPoi}
              />
            )}
            <div className="view-switcher terrain-controls" role="group" aria-label="Vista y calidad">
              <select aria-label="Perspectiva" value={view} disabled={!mapInstance} onChange={(event) => handleView(event.target.value as ViewMode)}>
                {!view && <option value="">Vista libre</option>}
                {Object.entries(mapConfig.cameraPresets).map(([key, preset]) => <option key={key} value={key}>{preset.label}</option>)}
              </select>
              <select aria-label="Representación" value={representation} onChange={(event) => setRepresentation(event.target.value as Representation)}>
                <option value="cartografica">Cartográfica</option>
                <option value="diorama">Diorama</option>
                <option value="detallada">Arquitectura detallada</option>
              </select>
              <select aria-label="Calidad gráfica" value={quality} onChange={(event) => setQuality(event.target.value as Quality)}>
                <option value="baja">Baja</option>
                <option value="media">Media</option>
                <option value="alta">Alta</option>
              </select>
              {terrainConfig && (
                <button type="button" aria-pressed={terrainEnabled} onClick={() => {
                  setTerrainError(false);
                  setTerrainEnabled((enabled) => !enabled);
                }}>Relieve</button>
              )}
            </div>
            {is3D && representation !== 'cartografica' && <span className="architecture-note">
              {representation === 'detallada' ? 'Huellas cartográficas · fachadas generadas' : 'Arquitectura estilizada'}
              {quality !== 'baja' && ' · vegetación estimada'}
              {representation === 'detallada' && landmarkLabels.map(({ name, approximate, license }) => (
                <span key={name} className="landmark-credit">{name}{approximate ? ' · aproximación' : ''} · {license}</span>
              ))}
            </span>}
          </>
        )}
        {shouldRenderMapLibre && selectedCustomPoi && (
          <aside className="real-map-info-panel" aria-live="polite" aria-label="Información del punto seleccionado">
            <span className={`real-map-info-panel__type real-map-info-panel__type--${selectedCustomPoi.type}`}>
              {customPoiTypeLabels[selectedCustomPoi.type]}
            </span>
            <strong>{selectedCustomPoi.name}</strong>
            <p>{selectedCustomPoi.description}</p>
            <button
              type="button"
              onClick={() => setSelectedCustomPoi(null)}
              aria-label="Cerrar información del punto seleccionado"
            >
              Cerrar
            </button>
          </aside>
        )}
        {shouldRenderMapLibre && isPoiEditorEnabled && poiEditorDraft && (
          <aside className="poi-editor-panel" aria-live="polite" aria-label="Editor manual de POIs">
            <span className="poi-editor-panel__eyebrow">Editor POI activo</span>
            <strong>Coordenadas capturadas</strong>
            <p>
              Lng: <code>{poiEditorDraft.lng}</code> · Lat: <code>{poiEditorDraft.lat}</code>
            </p>
            <pre><code>{poiEditorDraft.snippet}</code></pre>
            <div className="poi-editor-panel__actions">
              <button type="button" onClick={handleCopyPoiSnippet} aria-label="Copiar snippet de POI">
                Copiar snippet
              </button>
              <button type="button" onClick={() => setPoiEditorDraft(null)} aria-label="Cerrar editor de POI">
                Cerrar
              </button>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
