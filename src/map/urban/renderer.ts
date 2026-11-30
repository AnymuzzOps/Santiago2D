import { MercatorCoordinate, type CustomLayerInterface, type ExpressionSpecification, type Map as MapLibreMap } from 'maplibre-gl';
import {
  AmbientLight, BoxGeometry, BufferAttribute, BufferGeometry, Camera, DataTexture, DirectionalLight, DoubleSide,
  Group, InstancedMesh, LinearFilter, Matrix4, Mesh, MeshStandardMaterial, Object3D, Scene, SRGBColorSpace, WebGLRenderer,
} from 'three';
import { sunAzimuth, type Quality } from '../terrain';
import { ChunkCache } from './cache';
import { chooseLod, chunkKey, groundFootprint, origin, pilot, projectLocal, readFootprint, type Building, type Footprint, type Lod } from './footprints';
import { atlasSize, makeAtlas } from './materials';
import type { MeshChunk } from './mesh';

export const urbanLayerId = 'santiago-urban-detail';
const replacedLayers = ['buildings-simplified', 'diorama-buildings-volume'];
const budgets = { baja: 110, media: 220, alta: 300 };
const chunkLimit = 12;
const root = MercatorCoordinate.fromLngLat(origin);
const scale = root.meterInMercatorCoordinateUnits();
const transform = new Matrix4().set(scale, 0, 0, root.x, 0, 0, scale, root.y, 0, scale, 0, 0, 0, 0, 0, 1);
const attributesUrl = import.meta.env.VITE_URBAN_ATTRIBUTES_URL?.trim();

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
  let supplemental: Record<string, Record<string, unknown>> = {};
  let map: MapLibreMap;
  let renderer: WebGLRenderer;
  let worker: Worker | undefined;
  let disposed = false;
  let lod: Lod = 0;
  let timer = 0;
  let signature = '';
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

  function publishReplacement() {
    if (!map.getStyle()) return;
    const ids = [...new Set([...active.values()].flatMap(({ entry }) => entry.ids))].sort((a, b) => a - b);
    const next = ids.join(',');
    const filter: ExpressionSpecification | null = ids.length ? ['!', ['in', ['id'], ['literal', ids]]] : null;
    let changed = false;
    for (const id of replacedLayers) {
      if (!map.getLayer(id)) continue;
      if (next !== signature || (ids.length && !map.getFilter(id))) {
        map.setFilter(id, filter);
        changed = true;
      }
    }
    signature = next;
    if (changed) map.triggerRepaint();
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
      desired.clear();
      reconcile();
      return;
    }

    const index = new Map<number, NonNullable<ReturnType<typeof readFootprint>>>();
    for (const candidate of map.querySourceFeatures('santiago', { sourceLayer: 'building' })) {
      if (typeof candidate.id !== 'number' || index.has(candidate.id)) continue;
      const entry = readFootprint(candidate as Footprint, supplemental[candidate.id], 14);
      if (!entry) continue;
      const [lng, lat] = entry.center;
      if (lng < pilot.west || lng > pilot.east || lat < pilot.south || lat > pilot.north || !view.contains(entry.center)) continue;
      const point = map.project(entry.center);
      const canvas = map.getCanvas();
      if (point.x < -70 || point.y < -70 || point.x > canvas.clientWidth + 70 || point.y > canvas.clientHeight + 70) continue;
      index.set(candidate.id, entry);
    }

    const center = map.getCenter();
    const distance = (point: [number, number]) => (point[0] - center.lng) ** 2 + (point[1] - center.lat) ** 2;
    const selected = [...index.values()].sort((a, b) => distance(a.center) - distance(b.center) || a.building.id - b.building.id);
    const cells = new Map<string, Building[]>();
    let count = 0;
    const terrain = Boolean(map.getTerrain());
    for (const entry of selected) {
      const cell = chunkKey(projectLocal(entry.center));
      if (cells.size >= chunkLimit && !cells.has(cell)) continue;
      const building = terrain ? groundFootprint(entry, (point) => map.queryTerrainElevation(point)) : entry.building;
      // During DEM streaming the map retains the cartographic extrusion until data exists.
      if (terrain && building.ground === 0) continue;
      const list = cells.get(cell) ?? [];
      list.push(building);
      cells.set(cell, list);
      if (++count === budgets[quality]) break;
    }
    const next = new Map<string, Request>();
    for (const [cell, buildings] of cells) {
      const geometrySignature = buildings.map((b) => [b.id, b.ground, b.foundation, b.height, b.roof, b.family, b.color, b.facade, b.roofMaterial, b.rise, b.orientation, b.bottom, b.floors]);
      const key = `${cell}:${lod}:${JSON.stringify(geometrySignature)}`;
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
    if (event.tile && (event.sourceId === 'santiago' || event.sourceId === 'santiago-dem')) schedule();
  };

  return {
    id: urbanLayerId,
    type: 'custom',
    renderingMode: '3d',
    onAdd(instance, gl) {
      map = instance;
      renderer = new WebGLRenderer({ context: gl as WebGL2RenderingContext, canvas: map.getCanvas() });
      renderer.autoClear = false;
      const sunlight = new DirectionalLight('#fff0d9', 2.3);
      const azimuth = sunAzimuth * Math.PI / 180;
      sunlight.position.set(Math.sin(azimuth) * 30, 34, -Math.cos(azimuth) * 30);
      scene.add(sunlight, new AmbientLight('#d8e5ed', 1.25));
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
          reconcile();
        };
        worker.onerror = () => {
          worker?.terminate();
          worker = undefined;
          desired.clear();
          reconcile();
        };
      } catch {
        return;
      }
      loadStart = performance.now();
      map.on('moveend', schedule);
      map.on('terrain', schedule);
      map.on('sourcedata', handleCoverage);
      if (attributesUrl) {
        void fetch(attributesUrl, { signal: workerController.signal })
          .then((response) => response.ok ? response.json() : null)
          .then((data) => {
            if (!disposed && data && typeof data === 'object' && !Array.isArray(data)) {
              supplemental = data;
              schedule();
            }
          }).catch(() => {});
      }
      schedule();
    },
    render(_gl, input) {
      if (!active.size) return;
      camera.projectionMatrix.fromArray(input.defaultProjectionData.mainMatrix).multiply(transform);
      renderer.resetState();
      renderer.render(scene, camera);
      const now = performance.now();
      if (now - lastMetric > 500) {
        lastMetric = now;
        map.getContainer().dispatchEvent(new CustomEvent('santiago-urban-metrics', { detail: {
          lod, buildings: new Set([...active.values()].flatMap(({ entry }) => entry.ids)).size,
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
      workerController.abort();
      worker?.terminate();
      map.off('moveend', schedule);
      map.off('terrain', schedule);
      map.off('sourcedata', handleCoverage);
      active.clear();
      publishReplacement();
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
