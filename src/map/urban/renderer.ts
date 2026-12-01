import { MercatorCoordinate, type CustomLayerInterface, type ExpressionSpecification, type Map as MapLibreMap } from 'maplibre-gl';
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Camera, DataTexture, DirectionalLight, DoubleSide,
  Group, HemisphereLight, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshStandardMaterial, Object3D, Scene, SRGBColorSpace, Texture, WebGLRenderer,
} from 'three';
import { sunAzimuth, type Quality } from '../terrain';
import { canUsePremium, installPremiumSource, removePremiumSource, showPremium } from '../premium/source';
import { premiumLayers, premiumSource, validatePremiumData, vectorLayers, type PremiumData } from '../premium/district';
import { landmarkMatches, readLandmarks, type Landmark } from '../premium/landmarks';
import { diagnosticsEnabled, type PremiumDiagnostics } from '../premium/diagnostics';
import { footprintBounds, intersection } from '../premium/district';
import { ChunkCache } from './cache';
import { chunkKey, groundFootprint, origin, pilot, projectedLod, projectLocal, readFootprint, type Building, type Footprint, type Lod } from './footprints';
import { atlasSize, makeAtlas } from './materials';
import type { MeshChunk } from './mesh';

export const urbanLayerId = 'santiago-urban-detail';
const allBuildingLayers = [...vectorLayers, ...premiumLayers];
const budgets = { baja: 110, media: 220, alta: 300 };
const chunkLimit = 12;
const root = MercatorCoordinate.fromLngLat(origin);
const scale = root.meterInMercatorCoordinateUnits();
const transform = new Matrix4().set(scale, 0, 0, root.x, 0, 0, scale, root.y, 0, scale, 0, 0, 0, 0, 0, 1);
const attributesUrl = import.meta.env.VITE_URBAN_ATTRIBUTES_URL?.trim();
const premiumUrl = import.meta.env.VITE_PREMIUM_BUILDINGS_URL?.trim()
  || (import.meta.env.SANTIAGO_BUNDLED_PREMIUM ? `${import.meta.env.BASE_URL}premium/r1/buildings.geojson` : undefined);
const landmarksUrl = import.meta.env.VITE_PREMIUM_LANDMARKS_URL?.trim()
  || (import.meta.env.SANTIAGO_BUNDLED_PREMIUM ? `${import.meta.env.BASE_URL}premium/r1/landmarks.json` : undefined);

function disposeAsset(group: Group) {
  const resources = new Set<{ dispose(): void }>();
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    resources.add(object.geometry);
    if (object instanceof InstancedMesh) resources.add(object);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      resources.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) resources.add(value);
    }
  });
  resources.forEach((resource) => resource.dispose());
}

type Request = { key: string; buildings: Building[]; lod: Exclude<Lod, 0> };
type Rendered = { group: Group; ids: number[]; bytes: number; millis: number };
type Reply = { key: string; mesh?: MeshChunk; failed?: boolean };

export function createUrbanLayer(quality: Quality): CustomLayerInterface {
  const camera = new Camera();
  const scene = new Scene();
  // Mip level 2 still leaves several texels between adjacent atlas panels.
  const atlas = new DataTexture(makeAtlas(), atlasSize, atlasSize);
  atlas.colorSpace = SRGBColorSpace;
  atlas.magFilter = LinearFilter;
  atlas.minFilter = LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  const finish = new DataTexture(makeAtlas(true), atlasSize, atlasSize);
  finish.magFilter = LinearFilter;
  finish.minFilter = LinearMipmapLinearFilter;
  finish.generateMipmaps = true;
  finish.needsUpdate = true;
  const surface = new MeshStandardMaterial({
    map: atlas, vertexColors: true, roughness: 0.88, metalness: 0.52,
    roughnessMap: finish, metalnessMap: finish, side: DoubleSide,
  });
  const fixturesMaterial = new MeshStandardMaterial({ color: '#c6b7a4', roughness: 0.61, metalness: 0.1 });
  const cube = new BoxGeometry();
  const object = new Object3D();
  const workerController = new AbortController();
  const cache = new ChunkCache<Rendered>(20, ({ group }) => {
    for (const child of group.children) {
      if (child instanceof InstancedMesh) child.dispose();
      else if (child instanceof Mesh) child.geometry.dispose();
    }
  });
  const active = new Map<string, { key: string; entry: Rendered }>();
  const pending = new Set<string>();
  const failed = new Set<string>();
  type Entry = NonNullable<ReturnType<typeof readFootprint>>;
  const premiumIndex = new Map<string, { entry: Entry; source: Footprint }[]>();
  const terrainCache = new WeakMap<Entry, { revision: number; building: Building }>();
  let terrainRevision = 0;
  const previousLod = new Map<string, Exclude<Lod, 0>>();
  let desired = new Map<string, Request>();
  let premiumData: PremiumData | undefined;
  let loadState: PremiumDiagnostics['loading'] = premiumUrl ? 'cargando' : 'sin configurar';
  let premiumError: string | null = null;
  let discarded: number | null = null;
  let onScreen = new Set<number>();
  let usingPremium = false;
  let landmarks: Landmark[] = [];
  const models = new Map<Landmark, Group | null>();
  let selectedLandmarks = new Map<Landmark, { center: [number, number]; ground: number }>();
  const displayedLandmarks = new Set<Landmark>();
  let supplemental: Record<string, Record<string, unknown>> = {};
  let map: MapLibreMap;
  let renderer: WebGLRenderer;
  let worker: Worker | undefined;
  let disposed = false;
  let lod: Lod = 0;
  let timer = 0;
  let reconcileTimer = 0;
  let signature = '';
  let landmarkSignature = '';
  let lastMetric = 0;
  let firstBuild = 0;
  let loadStart = 0;
  let workerJobs = 0;
  let selectionMs = 0;
  let movingFrame = 0;
  let slowFrames = 0;
  let deferCloseDetail = false;
  let refineTimer = 0;
  let frameSubmissions = 0;
  let lastView: { center: [number, number]; zoom: number; pitch: number; bearing: number } | undefined;

  function install(mesh: MeshChunk): Rendered {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
    geometry.setAttribute('color', new BufferAttribute(mesh.colors, 3));
    geometry.setAttribute('uv', new BufferAttribute(mesh.uvs, 2));
    geometry.computeBoundingSphere();
    const group = new Group();
    group.add(new Mesh(geometry, surface));
    if (mesh.fixtures.length) {
      const fixtures = new InstancedMesh(cube, fixturesMaterial, mesh.fixtures.length / 7);
      for (let i = 0; i < mesh.fixtures.length; i += 7) {
        object.position.fromArray(mesh.fixtures, i);
        object.scale.fromArray(mesh.fixtures, i + 3);
        object.rotation.y = mesh.fixtures[i + 6];
        object.updateMatrix();
        fixtures.setMatrixAt(i / 7, object.matrix);
      }
      fixtures.computeBoundingSphere();
      group.add(fixtures);
    }
    return {
      group, ids: mesh.ids, millis: mesh.millis,
      bytes: mesh.positions.byteLength + mesh.normals.byteLength + mesh.colors.byteLength + mesh.uvs.byteLength
        + mesh.fixtures.length / 7 * 64,
    };
  }

  function reportDiagnostics(ids = new Set<number>()) {
    if (!diagnosticsEnabled) return;
    const exclusive = usingPremium && map.getLayer(vectorLayers[1]) && map.getLayer(premiumLayers[1])
      && map.getPaintProperty(vectorLayers[1], 'fill-extrusion-opacity') === 0
      && map.getPaintProperty(premiumLayers[1], 'fill-extrusion-opacity') === 1
      && Boolean(map.getFilter(premiumLayers[1]));
    const detail: PremiumDiagnostics = {
      source: usingPremium ? 'osm' : 'vector', loading: loadState, footprints: premiumData?.features.length ?? 0,
      detailed: [...ids].filter((id) => onScreen.has(id)).length, coverage: premiumData?.coverage ?? null,
      discarded, lod, exclusive: Boolean(exclusive), error: premiumError,
    };
    map.getContainer().dispatchEvent(new CustomEvent('santiago-premium-diagnostics', { detail }));
  }

  function publishReplacement() {
    if (!map.getStyle()) return;
    const ids = [...new Set([
      ...[...active.values()].flatMap(({ entry }) => entry.ids),
      ...[...displayedLandmarks].map(({ id }) => id),
    ])].sort((a, b) => a - b);
    const next = `${usingPremium}:${ids.join(',')}`;
    const target = new Set<string>(usingPremium ? premiumLayers : vectorLayers);
    const filter: ExpressionSpecification | null = ids.length ? ['!', ['in', ['id'], ['literal', ids]]] : null;
    for (const id of allBuildingLayers) {
      if (!map.getLayer(id)) continue;
      const current = map.getFilter(id);
      if (target.has(id)) {
        if (next !== signature || (ids.length && !current)) map.setFilter(id, filter);
      } else if (current) map.setFilter(id, null);
    }
    signature = next;
    reportDiagnostics(new Set(ids));
    const labels = [...displayedLandmarks].map(({ name, approximate, license }) => ({ name, approximate, license }));
    const labelSignature = JSON.stringify(labels);
    if (landmarkSignature !== labelSignature) {
      landmarkSignature = labelSignature;
      map.getContainer().dispatchEvent(new CustomEvent('santiago-urban-landmarks', { detail: labels }));
    }
  }

  function clearDetail() {
    desired.clear();
    selectedLandmarks.clear();
    for (const { entry } of active.values()) scene.remove(entry.group);
    active.clear();
    for (const landmark of displayedLandmarks) scene.remove(models.get(landmark)!);
    displayedLandmarks.clear();
    publishReplacement();
  }

  function updateSource(use: boolean) {
    if (usingPremium === use) return;
    clearDetail();
    usingPremium = use;
    showPremium(map, use);
    reportDiagnostics();
  }

  function reconcileLandmarks() {
    let changed = false;
    const proceduralIds = new Set([...active.values()].flatMap(({ entry }) => entry.ids));
    for (const landmark of displayedLandmarks) {
      if (selectedLandmarks.has(landmark) && !proceduralIds.has(landmark.id)) continue;
      scene.remove(models.get(landmark)!);
      displayedLandmarks.delete(landmark);
      changed = true;
    }
    for (const [landmark, { center, ground }] of selectedLandmarks) {
      const model = models.get(landmark);
      if (!model || proceduralIds.has(landmark.id)) continue;
      if (model.position.x !== center[0] || model.position.y !== ground || model.position.z !== center[1]) {
        model.position.set(center[0], ground, center[1]);
        changed = true;
      }
      if (!displayedLandmarks.has(landmark)) {
        scene.add(model);
        displayedLandmarks.add(landmark);
        changed = true;
      }
    }
    return changed;
  }

  function loadLandmark(landmark: Landmark) {
    if (models.has(landmark)) return;
    models.set(landmark, null);
    void import('three/addons/loaders/GLTFLoader.js')
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(landmark.model))
      .then(({ scene: asset }) => {
        if (disposed) { disposeAsset(asset); return; }
        const model = new Group();
        asset.rotation.y = -landmark.bearing * Math.PI / 180;
        model.add(asset);
        models.set(landmark, model);
        schedule();
      }).catch(() => {});
  }

  function reconcile() {
    let changed = false;
    for (const [cell, current] of active) {
      const request = desired.get(cell);
      if (request && !failed.has(request.key)) continue;
      scene.remove(current.entry.group);
      active.delete(cell);
      changed = true;
    }
    for (const [cell, request] of desired) {
      const current = active.get(cell);
      if (current?.key === request.key) continue;
      const entry = cache.get(request.key);
      if (!entry) continue;
      if (current) scene.remove(current.entry.group);
      active.set(cell, { key: request.key, entry });
      scene.add(entry.group);
      changed = true;
    }
    changed = reconcileLandmarks() || changed;
    publishReplacement();
    for (const { key, buildings, lod } of desired.values()) {
      if (!worker || map.isMoving() || pending.size >= 2) break;
      if (pending.has(key) || failed.has(key) || cache.get(key)) continue;
      pending.add(key);
      workerJobs++;
      worker.postMessage({ key, buildings, lod });
    }
    if (changed) map.triggerRepaint();
  }

  function update() {
    timer = 0;
    if (disposed || !map.getStyle()) return;
    if (map.isMoving()) return;
    const started = performance.now();
    // Geographic coverage and pitch remain coarse gates. Cell LOD is chosen in CSS pixels.
    const zoomReady = map.getZoom() >= (lod ? 14.65 : 14.85);
    lod = map.getPitch() >= (lod ? 5 : 8) && zoomReady ? (lod || 1) : 0;
    const view = map.getBounds();
    if (!lod || !worker || view.getWest() > pilot.east || view.getEast() < pilot.west
      || view.getSouth() > pilot.north || view.getNorth() < pilot.south || !map.getSource('santiago')) {
      updateSource(false);
      clearDetail();
      return;
    }

    if (premiumData && !map.getSource(premiumSource)) installPremiumSource(map, premiumData);
    updateSource(Boolean(premiumData && canUsePremium(map, premiumData, usingPremium)));
    discarded = usingPremium ? 0 : null;
    onScreen = new Set();
    const region = { west: view.getWest(), south: view.getSouth(), east: view.getEast(), north: view.getNorth() };
    const minimum = chunkKey(projectLocal([region.west, region.north])).split('/').map(Number);
    const maximum = chunkKey(projectLocal([region.east, region.south])).split('/').map(Number);
    const candidates: { entry?: Entry; source: Footprint }[] = [];
    if (usingPremium) {
      for (let x = minimum[0]; x <= maximum[0]; x++) for (let y = minimum[1]; y <= maximum[1]; y++) {
        candidates.push(...(premiumIndex.get(`${x}/${y}`) ?? []));
      }
    } else {
      for (const source of map.querySourceFeatures('santiago', { sourceLayer: 'building' }) as Footprint[]) {
        candidates.push({ source });
      }
    }
    const seen = new Set<number>();
    const canvas = map.getCanvas();
    const cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2;
    const selected: { entry: Entry; source: Footprint; distance: number; pixels: number; cell: string }[] = [];
    for (const candidate of candidates) {
      const id = candidate.source.id;
      if (typeof id !== 'number' || seen.has(id)) continue;
      const bounds = footprintBounds(candidate.source.geometry);
      if (!bounds || !intersection(bounds, region)) continue;
      const entry = candidate.entry ?? readFootprint(candidate.source, supplemental[id], 14);
      if (!entry) {
        if (discarded !== null && diagnosticsEnabled) discarded++;
        continue;
      }
      const [lng, lat] = entry.center;
      if (!usingPremium && (lng < pilot.west || lng > pilot.east || lat < pilot.south || lat > pilot.north)) continue;
      const point = map.project(entry.center);
      const cell = chunkKey(projectLocal(entry.center));
      const padding = active.has(cell) ? 150 : 85;
      if (point.x < -padding || point.y < -padding || point.x > cx * 2 + padding || point.y > cy * 2 + padding) continue;
      const near = map.project([bounds.west, bounds.south]);
      const far = map.project([bounds.east, bounds.north]);
      const edge = map.project([bounds.east, bounds.south]);
      const pixels = Math.max(near.dist(edge), edge.dist(far));
      const visible = point.x >= 0 && point.y >= 0 && point.x <= cx * 2 && point.y <= cy * 2;
      if (diagnosticsEnabled && visible) onScreen.add(id);
      const distance = Math.hypot((point.x - cx) / cx, (point.y - cy) / cy) + (visible ? 0 : 2);
      selected.push({ entry, source: candidate.source, distance, pixels, cell });
      seen.add(id);
    }
    selected.sort((a, b) => a.distance - b.distance || a.entry.building.id - b.entry.building.id);
    const cells = new Map<string, { buildings: Building[]; samples: number[] }>();
    let count = 0;
    selectedLandmarks = new Map();
    const byId = new Map(landmarks.filter(({ source }) => source === (usingPremium ? 'osm' : 'vector')).map((entry) => [entry.id, entry]));
    const terrain = Boolean(map.getTerrain());
    for (const { entry, source, cell, pixels } of selected) {
      if (cells.size >= chunkLimit && !cells.has(cell)) continue;
      let building = entry.building;
      if (terrain) {
        const cached = terrainCache.get(entry);
        if (cached?.revision === terrainRevision) building = cached.building;
        else {
          building = groundFootprint(entry, (point) => map.queryTerrainElevation(point));
          if (building.ground !== 0) terrainCache.set(entry, { revision: terrainRevision, building });
        }
      }
      // During DEM streaming the map retains the cartographic extrusion until data exists.
      if (terrain && building.ground === 0) continue;
      const landmark = pixels >= 13 ? byId.get(building.id) : undefined;
      if (landmark && landmarkMatches(landmark, source, usingPremium ? 'osm' : 'vector')) {
        loadLandmark(landmark);
        if (models.get(landmark)) {
          selectedLandmarks.set(landmark, { center: projectLocal(landmark.anchor), ground: building.ground + building.bottom });
          if (++count === budgets[quality]) break;
          continue;
        }
      }
      const list = cells.get(cell) ?? { buildings: [], samples: [] };
      list.buildings.push(building);
      list.samples.push(pixels);
      cells.set(cell, list);
      if (++count === budgets[quality]) break;
    }
    const next = new Map<string, Request>();
    lod = 1;
    const tier = deferCloseDetail && quality === 'alta' ? 'media' : quality;
    for (const [cell, { buildings, samples }] of cells) {
      samples.sort((a, b) => a - b);
      const current = active.get(cell)?.key === desired.get(cell)?.key ? desired.get(cell)?.lod : undefined;
      const level = projectedLod(samples[Math.floor(samples.length * 0.7)], current === 3 ? quality : tier, previousLod.get(cell));
      previousLod.set(cell, level);
      lod = Math.max(lod, level) as Lod;
      buildings.sort((a, b) => a.id - b.id);
      const geometrySignature = buildings.map((b) => [b.id, b.ground, b.foundation, b.height, b.roof, b.family, b.color, b.facade, b.roofMaterial, b.rise, b.orientation, b.bottom, b.floors]);
      const key = `${usingPremium ? "osm" : "vector"}:${cell}:${level}:${JSON.stringify(geometrySignature)}`;
      next.set(cell, { key, buildings, lod: level });
    }
    for (const cell of previousLod.keys()) if (!next.has(cell)) previousLod.delete(cell);
    selectionMs = performance.now() - started;
    const center = map.getCenter();
    lastView = { center: [center.lng, center.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    desired = next;
    const keys = new Set([...desired.values()].map(({ key }) => key));
    for (const key of failed) if (!keys.has(key)) failed.delete(key);
    reconcile();
  }

  function finishMove() {
    movingFrame = 0;
    deferCloseDetail = slowFrames >= 8;
    slowFrames = 0;
    window.clearTimeout(refineTimer);
    if (deferCloseDetail) refineTimer = window.setTimeout(() => {
      deferCloseDetail = false;
      schedule();
    }, 650);
    if (usingPremium && active.size && lastView && !deferCloseDetail
      && Math.abs(map.getZoom() - lastView.zoom) < 0.09 && Math.abs(map.getPitch() - lastView.pitch) < 2
      && Math.abs(map.getBearing() - lastView.bearing) < 2) {
      const point = map.project(lastView.center), canvas = map.getCanvas();
      if (Math.hypot(point.x - canvas.clientWidth / 2, point.y - canvas.clientHeight / 2) < 45) {
        reconcile();
        return;
      }
    }
    schedule();
  }

  function schedule() {
    if (!timer) timer = window.setTimeout(update, 120);
  }

  function refreshTerrain() {
    terrainRevision++;
    schedule();
  }

  const handleCoverage = (event: { sourceId?: string; tile?: unknown }) => {
    if (event.tile && event.sourceId === 'santiago-dem') refreshTerrain();
    else if (event.sourceId === premiumSource || (event.tile && event.sourceId === 'santiago')) schedule();
  };

  function leavePremiumOutsideCoverage() {
    if (usingPremium && premiumData && !canUsePremium(map, premiumData, true)) {
      updateSource(false);
      schedule();
    }
  }

  async function loadJson(url: string) {
    const response = await fetch(url, { signal: workerController.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers.get('content-length')) > 12_000_000) throw new Error('Archivo superior a 12 MB');
    const text = await response.text();
    if (text.length > 12_000_000) throw new Error('Archivo superior a 12 MB');
    return JSON.parse(text);
  }

  return {
    id: urbanLayerId,
    type: 'custom',
    renderingMode: '3d',
    onAdd(instance, gl) {
      map = instance;
      renderer = new WebGLRenderer({ context: gl as WebGL2RenderingContext, canvas: map.getCanvas() });
      renderer.autoClear = false;
      const sunlight = new DirectionalLight('#fff2df', 2.8);
      const azimuth = sunAzimuth * Math.PI / 180;
      sunlight.position.set(Math.sin(azimuth) * 30, 34, -Math.cos(azimuth) * 30);
      scene.add(sunlight, new HemisphereLight('#dce9f3', '#9b8474', 1.52));
      try {
        worker = new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<Reply>) => {
          pending.delete(data.key);
          if (disposed) return;
          if (data.mesh?.ids.length && [...desired.values()].some(({ key }) => key === data.key)) {
            if (!firstBuild) firstBuild = performance.now() - loadStart;
            const pinned = new Set([...active.values()].map(({ key }) => key));
            pinned.add(data.key);
            cache.put(data.key, install(data.mesh), pinned);
          } else if (!data.mesh?.ids.length) failed.add(data.key);
          if (!reconcileTimer) reconcileTimer = window.setTimeout(() => {
            reconcileTimer = 0;
            if (!disposed && map.getStyle()) reconcile();
          }, 48);
        };
        worker.onerror = () => {
          worker?.terminate();
          worker = undefined;
          updateSource(false);
          clearDetail();
        };
      } catch {
        return;
      }
      loadStart = performance.now();
      map.on('moveend', finishMove);
      map.on('move', leavePremiumOutsideCoverage);
      map.on('terrain', refreshTerrain);
      map.on('resize', schedule);
      map.on('sourcedata', handleCoverage);
      if (attributesUrl) {
        void loadJson(attributesUrl).then((data) => {
          if (!disposed && data && typeof data === 'object' && !Array.isArray(data)) {
            supplemental = data;
            schedule();
          }
        }).catch(() => {});
      }
      if (premiumUrl) {
        void loadJson(premiumUrl).then((data) => {
          if (disposed) return;
          premiumData = validatePremiumData(data);
          if (!premiumData) throw new Error('GeoJSON premium inválido');
          for (const source of premiumData.features) {
            const entry = readFootprint(source);
            if (!entry) continue;
            const cell = chunkKey(projectLocal(entry.center));
            const bucket = premiumIndex.get(cell) ?? [];
            bucket.push({ entry, source });
            premiumIndex.set(cell, bucket);
          }
          loadState = 'disponible';
          schedule();
        }).catch((error: unknown) => {
          if (disposed) return;
          loadState = 'error';
          const message = error instanceof Error ? error.message : '';
          premiumError = /^HTTP \d{3}$/.test(message) ? `GeoJSON premium: ${message}` : 'GeoJSON premium no disponible o inválido';
          reportDiagnostics();
        });
      }
      if (landmarksUrl) {
        const url = new URL(landmarksUrl, document.baseURI);
        void loadJson(url.href).then((data) => {
          if (disposed) return;
          landmarks = readLandmarks(data, url.href);
          schedule();
        }).catch(() => {});
      }
      schedule();
    },
    render(_gl, input) {
      if (!active.size && !displayedLandmarks.size) return;
      camera.projectionMatrix.fromArray(input.defaultProjectionData.mainMatrix).multiply(transform);
      const frameStarted = performance.now();
      if (map.isMoving()) {
        if (movingFrame && frameStarted - movingFrame > (quality === 'alta' ? 25 : 42)) slowFrames++;
        movingFrame = frameStarted;
      }
      renderer.resetState();
      renderer.render(scene, camera);
      frameSubmissions++;
      const now = performance.now();
      if (now - lastMetric > 500) {
        lastMetric = now;
        map.getContainer().dispatchEvent(new CustomEvent('santiago-urban-metrics', { detail: {
          lod, buildings: new Set([...active.values()].flatMap(({ entry }) => entry.ids)).size + displayedLandmarks.size,
          footprintSource: usingPremium ? 'osm' : 'vector',
          landmarkModels: [...displayedLandmarks].map(({ name, approximate, license, reference }) => ({ name, approximate, license, reference })),
          drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
          activeBytes: Math.ceil(atlasSize * atlasSize * 8 * 4 / 3) + [...active.values()].reduce((n, { entry }) => n + entry.bytes, 0),
          generationMs: [...active.values()].reduce((n, { entry }) => n + entry.millis, 0),
          firstChunkMs: firstBuild,
          workerJobs, selectionMs, frameSubmissions, renderSubmitMs: now - frameStarted,
        } }));
      }
    },
    onRemove() {
      disposed = true;
      window.clearTimeout(timer);
      window.clearTimeout(reconcileTimer);
      window.clearTimeout(refineTimer);
      workerController.abort();
      worker?.terminate();
      map.off('moveend', finishMove);
      map.off('move', leavePremiumOutsideCoverage);
      map.off('terrain', refreshTerrain);
      map.off('resize', schedule);
      map.off('sourcedata', handleCoverage);
      clearDetail();
      updateSource(false);
      lod = 0;
      reportDiagnostics();
      removePremiumSource(map);
      for (const model of models.values()) if (model) disposeAsset(model);
      cache.clear();
      cube.dispose();
      atlas.dispose();
      finish.dispose();
      surface.dispose();
      fixturesMaterial.dispose();
      renderer?.dispose();
    },
  };
}
