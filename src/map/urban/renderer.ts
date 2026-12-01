import { MercatorCoordinate, type CustomLayerInterface, type ExpressionSpecification, type Map as MapLibreMap } from 'maplibre-gl';
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Camera, DataTexture, DirectionalLight, DoubleSide,
  Group, HemisphereLight, InstancedMesh, LinearFilter, Matrix4, Mesh, MeshStandardMaterial, Object3D, Scene, SRGBColorSpace, Texture, WebGLRenderer,
} from 'three';
import { sunAzimuth, type Quality } from '../terrain';
import { canUsePremium, installPremiumSource, removePremiumSource, showPremium } from '../premium/source';
import { premiumLayers, premiumSource, validatePremiumData, vectorLayers, type PremiumData } from '../premium/district';
import { landmarkMatches, readLandmarks, type Landmark } from '../premium/landmarks';
import { diagnosticsEnabled, type PremiumDiagnostics } from '../premium/diagnostics';
import { footprintBounds, intersection } from '../premium/district';
import { ChunkCache } from './cache';
import { chooseLod, chunkKey, groundFootprint, origin, pilot, projectLocal, readFootprint, type Building, type Footprint, type Lod } from './footprints';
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
const landmarksUrl = import.meta.env.VITE_PREMIUM_LANDMARKS_URL?.trim();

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
  const atlas = new DataTexture(makeAtlas(), atlasSize, atlasSize);
  atlas.colorSpace = SRGBColorSpace;
  atlas.magFilter = LinearFilter;
  atlas.minFilter = LinearFilter;
  atlas.needsUpdate = true;
  const finish = new DataTexture(makeAtlas(true), atlasSize, atlasSize);
  finish.magFilter = finish.minFilter = LinearFilter;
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
    const proceduralIds = new Set([...active.values()].flatMap(({ entry }) => entry.ids));
    for (const landmark of displayedLandmarks) {
      if (selectedLandmarks.has(landmark) && !proceduralIds.has(landmark.id)) continue;
      scene.remove(models.get(landmark)!);
      displayedLandmarks.delete(landmark);
    }
    for (const [landmark, { center, ground }] of selectedLandmarks) {
      const model = models.get(landmark);
      if (!model || proceduralIds.has(landmark.id)) continue;
      model.position.set(center[0], ground, center[1]);
      if (!displayedLandmarks.has(landmark)) {
        scene.add(model);
        displayedLandmarks.add(landmark);
      }
    }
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
    for (const [cell, current] of active) {
      const request = desired.get(cell);
      if (request && !failed.has(request.key)) continue;
      scene.remove(current.entry.group);
      active.delete(cell);
    }
    for (const [cell, request] of desired) {
      const current = active.get(cell);
      if (current?.key === request.key) continue;
      const entry = cache.get(request.key);
      if (!entry) continue;
      if (current) scene.remove(current.entry.group);
      active.set(cell, { key: request.key, entry });
      scene.add(entry.group);
    }
    reconcileLandmarks();
    publishReplacement();
    for (const { key, buildings, lod } of desired.values()) {
      if (!worker || pending.size >= 2) break;
      if (pending.has(key) || failed.has(key) || cache.get(key)) continue;
      pending.add(key);
      worker.postMessage({ key, buildings, lod });
    }
    map.triggerRepaint();
  }

  function update() {
    timer = 0;
    if (disposed || !map.getStyle()) return;
    lod = map.getPitch() > 4 ? chooseLod(map.getZoom(), quality, lod) : 0;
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
    const candidates = usingPremium ? premiumData!.features
      : map.querySourceFeatures('santiago', { sourceLayer: 'building' }) as Footprint[];
    const index = new Map<number, NonNullable<ReturnType<typeof readFootprint>>>();
    const sourceFootprints = new Map<number, Footprint>();
    for (const candidate of candidates) {
      if (typeof candidate.id !== 'number' || index.has(candidate.id)) continue;
      const entry = readFootprint(candidate, usingPremium ? undefined : supplemental[candidate.id], usingPremium ? undefined : 14);
      if (!entry) {
        if (diagnosticsEnabled && discarded !== null) {
          const bounds = footprintBounds(candidate.geometry);
          if (bounds && intersection(bounds, region)) discarded++;
        }
        continue;
      }
      const [lng, lat] = entry.center;
      if (lng < pilot.west || lng > pilot.east || lat < pilot.south || lat > pilot.north || !view.contains(entry.center)) continue;
      const point = map.project(entry.center);
      const canvas = map.getCanvas();
      if (point.x < -70 || point.y < -70 || point.x > canvas.clientWidth + 70 || point.y > canvas.clientHeight + 70) continue;
      if (diagnosticsEnabled && point.x >= 0 && point.y >= 0 && point.x <= canvas.clientWidth && point.y <= canvas.clientHeight) {
        onScreen.add(candidate.id);
      }
      index.set(candidate.id, entry);
      sourceFootprints.set(candidate.id, candidate);
    }

    const center = map.getCenter();
    const distance = (point: [number, number]) => (point[0] - center.lng) ** 2 + (point[1] - center.lat) ** 2;
    const selected = [...index.values()].sort((a, b) => distance(a.center) - distance(b.center) || a.building.id - b.building.id);
    const cells = new Map<string, Building[]>();
    let count = 0;
    selectedLandmarks = new Map();
    const byId = new Map(landmarks.filter(({ source }) => source === (usingPremium ? 'osm' : 'vector')).map((entry) => [entry.id, entry]));
    const terrain = Boolean(map.getTerrain());
    for (const entry of selected) {
      const position = projectLocal(entry.center);
      const cell = chunkKey(position);
      if (cells.size >= chunkLimit && !cells.has(cell)) continue;
      const building = terrain ? groundFootprint(entry, (point) => map.queryTerrainElevation(point)) : entry.building;
      // During DEM streaming the map retains the cartographic extrusion until data exists.
      if (terrain && building.ground === 0) continue;
      const landmark = lod >= 2 ? byId.get(building.id) : undefined;
      if (landmark && landmarkMatches(landmark, sourceFootprints.get(building.id)!, usingPremium ? 'osm' : 'vector')) {
        loadLandmark(landmark);
        if (models.get(landmark)) {
          selectedLandmarks.set(landmark, { center: projectLocal(landmark.anchor), ground: building.ground + building.bottom });
          if (++count === budgets[quality]) break;
          continue;
        }
      }
      const list = cells.get(cell) ?? [];
      list.push(building);
      cells.set(cell, list);
      if (++count === budgets[quality]) break;
    }
    const next = new Map<string, Request>();
    for (const [cell, buildings] of cells) {
      const geometrySignature = buildings.map((b) => [b.id, b.ground, b.foundation, b.height, b.roof, b.family, b.color, b.facade, b.roofMaterial, b.rise, b.orientation, b.bottom, b.floors]);
      const key = `${usingPremium ? "osm" : "vector"}:${cell}:${lod}:${JSON.stringify(geometrySignature)}`;
      next.set(cell, { key, buildings, lod });
    }
    desired = next;
    const keys = new Set([...desired.values()].map(({ key }) => key));
    for (const key of failed) if (!keys.has(key)) failed.delete(key);
    reconcile();
  }

  function schedule() {
    if (!timer) timer = window.setTimeout(update, 120);
  }

  const handleCoverage = (event: { sourceId?: string; tile?: unknown }) => {
    if (event.sourceId === premiumSource || (event.tile && (event.sourceId === 'santiago' || event.sourceId === 'santiago-dem'))) schedule();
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
      map.on('moveend', schedule);
      map.on('move', leavePremiumOutsideCoverage);
      map.on('terrain', schedule);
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
      renderer.resetState();
      renderer.render(scene, camera);
      const now = performance.now();
      if (now - lastMetric > 500) {
        lastMetric = now;
        map.getContainer().dispatchEvent(new CustomEvent('santiago-urban-metrics', { detail: {
          lod, buildings: new Set([...active.values()].flatMap(({ entry }) => entry.ids)).size + displayedLandmarks.size,
          footprintSource: usingPremium ? 'osm' : 'vector',
          landmarkModels: [...displayedLandmarks].map(({ name, approximate, license, reference }) => ({ name, approximate, license, reference })),
          drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
          activeBytes: atlasSize * atlasSize * 8 + [...active.values()].reduce((n, { entry }) => n + entry.bytes, 0),
          generationMs: [...active.values()].reduce((n, { entry }) => n + entry.millis, 0),
          firstChunkMs: firstBuild,
        } }));
      }
    },
    onRemove() {
      disposed = true;
      window.clearTimeout(timer);
      window.clearTimeout(reconcileTimer);
      workerController.abort();
      worker?.terminate();
      map.off('moveend', schedule);
      map.off('move', leavePremiumOutsideCoverage);
      map.off('terrain', schedule);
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
