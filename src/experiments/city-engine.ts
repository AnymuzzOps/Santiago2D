import { makeDriveCar, stepDrive, chasePosition } from './drive-car';
import { makeDriveRoads, type DriveRoad } from './drive-roads';
import {
  Box3, CanvasTexture, Color, DirectionalLight, Fog, Frustum, Group, HemisphereLight, IcosahedronGeometry,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, Object3D, OrthographicCamera,
  PerspectiveCamera, PlaneGeometry, Scene, Texture, TOUCH, MOUSE, Vector3, WebGLRenderer,
  type CompressedTexture, type Material,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { profiles, sectorGrid, type LoadState, type Quality } from './city-streaming';
import { makeGroves, projectContactShadows } from './next-visual';
import { geometryBytes } from './geometry-memory';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export type NextExperiment = { drive?: boolean; isolate?: 'no-contact' | 'no-trees' | 'half-resolution' | 'coarse' | 'legacy-material' };
type Asset = { url: string; transferBytes: number; geometryBytes: number };
type Index = { version: number; district: { origin: [number, number]; targetHeight: number; scale: number };
  atlas: { url: string; bytes: number }; environment: { model: string; data: string };
  sectors: { id: string; scope?: string; bounds: [[number, number, number], [number, number, number]]; horizon: Asset[]; detail: Asset[] }[];
  territory?: { surface?: string };
  contacts: [number, number, number, number][];
  landmarks: { anchor: [number, number]; url: string; fallback?: Asset }[];
};
type Ground = { roads: DriveRoad[]; terrain: { size: number; bounds: [number, number, number, number]; heights: number[] }; trees: [number, number][] };
type Metrics = { residentBytes: number; transferredBytes: number; drawings: number; triangles: number; decodeMs: number;
  geometryResidentBytes: number; buildingsReady: boolean; complete: boolean; outside: boolean; exhausted: number; visibleSectors: number; installMs?: number; shaderMs?: number; submitMs?: number; selections?: number; reloads?: number; prepMs?: number; renderMs?: number; renderedFrames?: number; planningMs?: number; internalResolution?: [number, number]; driving?: { speed: number; x: number; z: number }; pose: { azimuth: number; pitch: number; zoom: number; target: number[] } };
const local = `${import.meta.env.BASE_URL}experimentos/ciudad/`;
const defaultIndex = new URL(local + 'index.json', location.href).href;
const targetBudget = 18 * 1024 ** 2;

function dispose(group: Group, shared?: Material) {
  const resources = new Set<{ dispose(): void }>();
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    resources.add(object.geometry);
    if (object instanceof InstancedMesh) resources.add(object);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material === shared) continue;
      resources.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) resources.add(value);
    }
  });
  resources.forEach((value) => value.dispose());
}

function ownedTextureBytes(group: Group) {
  const sources = new Map<object, number>();
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) {
        if (!(value instanceof Texture) || sources.has(value.source)) continue;
        const width = Number(value.image?.width), height = Number(value.image?.height);
        if (width > 0 && height > 0) {
          sources.set(value.source, Math.ceil(width * height * 8 * (value.generateMipmaps ? 4 / 3 : 1)));
        }
      }
    }
  });
  return [...sources.values()].reduce((sum, size) => sum + size, 0);
}

class SharedKtx extends KTX2Loader {
  private readonly decoded = new Map<string, Promise<CompressedTexture>>();
  bytes = 0;

  override load(url: string, done: (texture: CompressedTexture) => void,
    progress?: (event: ProgressEvent) => void, fail?: (error: unknown) => void) {
    let entry = this.decoded.get(url);
    if (!entry) {
      entry = new Promise<CompressedTexture>((resolve, reject) => super.load(url, resolve, progress, reject));
      this.decoded.set(url, entry);
      void entry.then((texture) => {
        this.bytes += texture.mipmaps.reduce((sum, level) => sum + (level.data?.byteLength ?? 0) * 2, 0);
      }, () => { this.decoded.delete(url); });
    }
    void entry.then((texture) => done(texture.clone()), fail);
  }

  override dispose() {
    for (const texture of this.decoded.values()) void texture.then((value) => value.dispose(), () => {});
    this.decoded.clear();
    super.dispose();
    return this;
  }
}

async function response(url: string, signal: AbortSignal) {
  const result = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
  if (!result.ok) throw new Error(`HTTP ${result.status}`);
  return result;
}

async function recoverResponse(url: string, signal: AbortSignal) {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    try { return await response(url, signal); } catch (error) {
      last = error;
      if (attempt === 2 || signal.aborted) break;
      await new Promise<void>((resolve) => window.setTimeout(resolve, 300 * 2 ** attempt));
    }
  }
  throw last;
}

function terrainHeight(terrain: Ground['terrain'], x: number, z: number) {
  const [west, north, east, south] = terrain.bounds, edge = terrain.size - 1;
  const gx = Math.max(0, Math.min(edge, (x - west) / (east - west) * edge));
  const gz = Math.max(0, Math.min(edge, (z - north) / (south - north) * edge));
  const col = Math.min(edge - 1, Math.floor(gx)), row = Math.min(edge - 1, Math.floor(gz));
  const u = gx - col, v = gz - row, at = row * terrain.size + col, h = terrain.heights;
  return (h[at] * (1 - u) + h[at + 1] * u) * (1 - v) + (h[at + terrain.size] * (1 - u) + h[at + terrain.size + 1] * u) * v;
}

export async function startCity(canvas: HTMLCanvasElement, signal: AbortSignal, zoom: number, comparison: boolean,
  report: (value: Metrics) => void, optimized?: { quality: Quality; margin: number; update(value: LoadState): void; next?: NextExperiment }) {
  const nextEngine = optimized?.next;
  const isolation = nextEngine?.isolate;
  const nextIndex = import.meta.env.DEV ? defaultIndex : local + 'b7-index.json';
  const indexUrl = new URL(nextEngine ? nextIndex : import.meta.env.VITE_URBAN_SECTOR_INDEX?.trim() || defaultIndex, location.href).href;
  const indexResponse = nextEngine ? recoverResponse : response;
  const index = await (await indexResponse(indexUrl, signal)).json() as Index;
  if (index.version !== 1 || index.sectors.length === 0) throw new Error('Índice urbano incompatible');
  signal.throwIfAborted();
  const resolve = (path: string) => new URL(path, indexUrl).href;
  const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const scene = new Scene();
  const sky = nextEngine ? '#c4d2d0' : '#b3b9b8';
  scene.background = new Color(sky);
  scene.fog = new Fog(sky, 1050, 2200);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 1, 2800);
  const center = new Vector3(index.district.origin[0], index.district.targetHeight, index.district.origin[1]);
  const eye = new Vector3(150, 330, 240).normalize().multiplyScalar(950);
  const controls = new OrbitControls(camera, canvas);
  controls.zoomToCursor = true;
  controls.enableDamping = false;
  controls.screenSpacePanning = true;
  controls.minZoom = 0.52;
  controls.maxZoom = 4.2;
  controls.maxPolarAngle = Math.PI * 0.43;
  controls.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
  controls.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
  controls.listenToKeyEvents(canvas);

  const boot = [true, false, false, false, false, false, false];
  const initial = new Set<string>();
  const loadedOnce = new Set<string>();
  let submitMs = 0, renderedFrames = 0, planningMs = 0, renderMs = 0;
  let needsPaint = true;
  let initialCount = 0, installMs = 0, shaderMs = 0, selections = 0, reloads = 0, prepMs = 0;
  const bootStart = performance.now();
  let bootWarning: string | undefined, reduced = false, warming = false, warmDone = false;
  let warmFailed = false, atlasReady = false, prepDeadline = 0, releaseFrame = 0;
  let quality = optimized?.quality ?? 'alto';
  const ram = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const autoTier: keyof typeof profiles = ram !== undefined && ram <= 4 ? 'medio' : 'alto';
  let motionDensity = 1, slowMotion = 0, previousMotionFrame = 0, restoreTimer = 0;
  const emit = () => optimized?.update({ steps: boot.slice(), loaded: initialCount, total: initial.size,
    warning: bootWarning, reduced });
  if (optimized) { controls.enabled = false; emit(); }

  const sun = new DirectionalLight(nextEngine ? '#fff3df' : '#fff1d8', nextEngine ? 2.18 : 2.45);
  sun.position.set(-30, 42, -30);
  scene.add(sun, new HemisphereLight(nextEngine ? '#d1e6ff' : '#dce9f4', nextEngine ? '#ab8468' : '#ad947b', 1.35));
  const ground = new Group();
  scene.add(ground);
  if (optimized) {
    scene.updateMatrixWorld(true);
    scene.matrixWorldAutoUpdate = false;
  }
  const ktx = new SharedKtx().setWorkerLimit(1).detectSupport(renderer);
  if (optimized && typeof Worker !== 'undefined') MeshoptDecoder.useWorkers(1);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx);
  let warmedTexture: CompressedTexture | undefined;
  if (optimized) {
    const atlas = new Promise<void>((resolveAtlas, reject) => {
      ktx.load(resolve(index.atlas.url), (texture) => {
        if (dead) texture.dispose();
        else {
          warmedTexture = texture;
          try { renderer.initTexture(texture); } catch (error) { reject(error); return; }
        }
        resolveAtlas();
      }, undefined, reject);
    });
    void Promise.all([MeshoptDecoder.ready, atlas]).then(() => {
      if (dead) return;
      atlasReady = true;
      boot[1] = true;
      emit();
      redraw();
    }).catch(() => { if (!dead) { bootWarning = 'No se pudo preparar el atlas de fachadas.'; emit(); redraw(); } });
  }
  const cache = new Map<string, { group: Group; bytes: number }>();
  const pending = new Map<string, AbortController>();
  const overBudget = new Map<string, number>();
  const retries = new Map<string, { attempts: number; next: number }>();
  const visible = new Set<string>();
  const fine = new Set<string>();
  const sectors = index.sectors.filter((sector) => !comparison || (nextEngine ? sector.scope === 'pilot' : sector.scope !== 'halo')).map((sector) => ({
    ...sector, box: new Box3(new Vector3(...sector.bounds[0]), new Vector3(...sector.bounds[1])),
  }));
  const coverage = new Box3();
  sectors.forEach(({ box }) => coverage.union(box));
  const frustum = new Frustum(), projection = new Matrix4(), size = new Vector3();
  let frame = 0, retryTimer = 0, density = 1, stalled = 0, groundBytes = 0, transfer = 0, decode = 0, memory = 0;
  let groundGeometry = 0;
  let territoryFailed = false;
  let groundReady = false, dead = false, groundFailed = false, landmarkReady = false;
  const detailAssets = new Set(optimized ? sectors.flatMap((sector) => sector.detail.map(({ url }) => url)) : []);
  const grid = optimized ? sectorGrid(sectors) : undefined;
  const staged = new Map<string, Group>();
  let cameraDirty = true, planDirty = true, previousSelect = -Infinity, lastMotion = -Infinity;
  let planTimer = 0, selectionTarget = new Vector3(), plannedZoom = zoom;
  const velocity = new Vector3();
  let choices: typeof sectors = [], neighbors: typeof sectors = [];
  let snapshot = { complete: false, coarseComplete: false, visibleSectors: 0, exhausted: 0 };
  let contactMask: CanvasTexture | undefined;
  let facade: MeshLambertMaterial | MeshStandardMaterial | undefined;
  function shareFacade(group: Group) {
    group.traverse((item) => {
      if (!(item instanceof Mesh) || !(item.material instanceof MeshStandardMaterial)
        || item.material.name !== 'Atlas Santiago2D') return;
      const material = item.material;
      if (!facade && nextEngine && isolation !== 'legacy-material') {
        facade = new MeshLambertMaterial({ map: material.map, color: material.color, vertexColors: material.vertexColors,
          side: material.side });
        material.dispose();
      } else if (!facade) {
        facade = material;
      } else if (material !== facade) {
        if (material.map !== facade.map) material.map?.dispose();
        material.dispose();
      }
      item.material = facade;
    });
  }
  const redraw = () => { if (!dead && !frame) frame = requestAnimationFrame(draw); };
  controls.addEventListener('change', () => {
    cameraDirty = true;
    needsPaint = true;
    if (boot[6]) {
      lastMotion = performance.now();
      window.clearTimeout(restoreTimer);
      restoreTimer = window.setTimeout(() => {
        if (motionDensity === 1) return;
        motionDensity = 1;
        slowMotion = 0;
        previousMotionFrame = 0;
        planDirty = true;
        redraw();
      }, 270);
    }
    redraw();
  });

  async function model(path: string, abort: AbortSignal, reliable = false) {
    const fetchModel = reliable && nextEngine ? recoverResponse : response;
    const bytes = await (await fetchModel(resolve(path), abort)).arrayBuffer();
    transfer += bytes.byteLength;
    abort.throwIfAborted();
    const started = performance.now();
    const { scene: group } = await loader.parseAsync(bytes, new URL('.', indexUrl).href);
    decode += performance.now() - started;
    if (abort.aborted) { dispose(group); abort.throwIfAborted(); }
    return group;
  }

  const chase = new PerspectiveCamera(65, 1, .17, 850);
  const keys = new Set<string>();
  let driving = false, previousDriveFrame = 0;
  let road: ReturnType<typeof makeDriveRoads> | undefined;
  let driveCar: Group | undefined;
  let driveTerrain: Ground['terrain'] | undefined;
  const vehicle = { x: 0, z: 0, yaw: 0, speed: 0 };

  function installGround(world: Group, groundData: Ground) {
    ground.add(world);
    boot[2] = true;
    emit();
    const { terrain, trees } = groundData;
    if (nextEngine?.drive) {
      driveTerrain = terrain;
      road = makeDriveRoads(groundData.roads, terrain.bounds, (x, z) => terrainHeight(terrain, x, z));
      driveCar = makeDriveCar();
      driveCar.visible = false;
      ground.add(road.group, driveCar);
    }
    if (!comparison && (!nextEngine || !index.territory?.surface)) {
      // Neutral ground beyond the surveyed mesh. The skyline uses real footprints,
      // with building foundations clamped to the nearest edge elevation.
      const backdrop = new Mesh(new PlaneGeometry(coverage.max.x - coverage.min.x + 350,
        coverage.max.z - coverage.min.z + 350), new MeshLambertMaterial({ color: '#ab977b' }));
      backdrop.rotation.x = -Math.PI / 2;
      backdrop.position.set((coverage.min.x + coverage.max.x) / 2, -0.7, (coverage.min.z + coverage.max.z) / 2);
      ground.add(backdrop);
    }
    if (nextEngine) {
      if (isolation !== 'no-contact') contactMask = projectContactShadows(world, index.contacts, terrain.bounds);
      if (isolation !== 'no-trees') ground.add(makeGroves(trees, (x, z) => terrainHeight(terrain, x, z)));
    } else {
      const holder = new Object3D();
      const crowns = new InstancedMesh(new IcosahedronGeometry(1, 1),
        new MeshLambertMaterial({ color: '#617747' }), trees.length);
      const shade = document.createElement('canvas');
      shade.width = shade.height = 64;
      const context = shade.getContext('2d')!;
      const gradient = context.createRadialGradient(32, 32, 4, 32, 32, 31);
      gradient.addColorStop(0, 'rgba(44, 34, 26, 0.45)');
      gradient.addColorStop(1, 'rgba(44, 34, 26, 0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 64, 64);
      const contacts = new InstancedMesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({
        map: new CanvasTexture(shade), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
      }), index.contacts.length);
      trees.forEach(([x, z], i) => {
        const height = 4 + (i % 7) * 0.34;
        holder.position.set(x, terrainHeight(terrain, x, z) + height * 0.69, z);
        holder.scale.set(height * 0.24, height * 0.36, height * 0.21);
        holder.updateMatrix();
        crowns.setMatrixAt(i, holder.matrix);
      });
      holder.rotation.x = -Math.PI / 2;
      index.contacts.forEach(([x, z, width, depth], i) => {
        holder.position.set(x + 2.8, terrainHeight(terrain, x, z) + 0.16, z + 2.8);
        holder.scale.set(width * 1.18, depth * 1.18, 1);
        holder.updateMatrix();
        contacts.setMatrixAt(i, holder.matrix);
      });
      ground.add(crowns, contacts);
    }
    if (optimized) ground.updateMatrixWorld(true);
    groundGeometry = geometryBytes(ground);
    groundBytes = groundGeometry + ownedTextureBytes(ground) + (contactMask ? 2 * 512 * 512 * 4 * 4 / 3 : 0);
    needsPaint = true;
    groundReady = true;
    boot[4] = true;
    planDirty = true;
    emit();
    redraw();
    const landmark = index.landmarks[0];
    if (landmark) {
      void model(landmark.url, signal, true).then((group) => {
        if (dead) { dispose(group); return; }
        const [x, z] = landmark.anchor;
        group.position.set(x, terrainHeight(terrain, x, z), z);
        ground.add(group);
        if (optimized) group.updateMatrixWorld(true);
        const bytes = geometryBytes(group);
        groundGeometry += bytes;
        groundBytes += bytes + ownedTextureBytes(group);
        landmarkReady = true;
        needsPaint = true;
        planDirty = true;
        redraw();
      }).catch(() => { redraw(); });
    }
  }

  if (nextEngine && !comparison && index.territory?.surface) {
    void model(index.territory.surface, signal, true).then((surface) => {
      if (dead) { dispose(surface); return; }
      ground.add(surface);
      surface.updateMatrixWorld(true);
      const bytes = geometryBytes(surface);
      groundGeometry += bytes;
      groundBytes += bytes;
      needsPaint = true;
      redraw();
    }).catch(() => {
      if (!dead) { territoryFailed = true; redraw(); }
    });
  }

  void Promise.all([model(index.environment.model, signal, true),
    indexResponse(resolve(index.environment.data), signal).then(async (item) => {
      const raw = await item.text();
      transfer += new TextEncoder().encode(raw).length;
      return JSON.parse(raw) as Ground;
    })]).then(([world, data]) => {
    if (dead) dispose(world);
    else installGround(world, data);
  }).catch(() => {
    groundFailed = true;
    planDirty = true;
    if (optimized && !dead) { bootWarning = 'No se pudo preparar el terreno y las calles.'; emit(); }
    redraw();
  });

  function evict(required: number, budget: number) {
    for (const [key, entry] of cache) {
      if (memory + required <= budget) break;
      if (visible.has(key) || (optimized && !boot[6] && initial.has(key))) continue;
      scene.remove(entry.group);
      dispose(entry.group, facade);
      cache.delete(key);
      memory -= entry.bytes;
    }
  }

  function enqueue(asset: Asset, budget: number) {
    const key = asset.url;
    const retry = retries.get(key);
    if (optimized && (overBudget.get(key) ?? -1) >= budget - memory) return;
    if (cache.has(key) || pending.has(key) || staged.has(key) || pending.size + staged.size >= 3 || (retry && (retry.attempts >= 3 || retry.next > performance.now()))) return;
    if (optimized && boot[6] && detailAssets.has(key) && !driving && performance.now() - lastMotion < 130) return;
    const abort = new AbortController();
    pending.set(key, abort);
    void model(key, abort.signal).then((group) => {
      if (dead) { dispose(group); return; }
      if (optimized) {
        staged.set(key, group);
        return;
      }
      install(key, group, budget);
    }).catch(() => {
      if (!abort.signal.aborted && !dead) {
        const attempts = (retry?.attempts ?? 0) + 1;
        retries.set(key, { attempts, next: performance.now() + (400 * 2 ** (attempts - 1)) });
      }
    }).finally(() => { pending.delete(key); planDirty = true; redraw(); });
  }

  function install(key: string, group: Group, budget: number) {
    const started = performance.now();
    shareFacade(group);
    const bytes = geometryBytes(group);
    evict(bytes, budget);
    if (memory + bytes > budget) {
      dispose(group, facade);
      if (optimized) overBudget.set(key, budget - memory);
      else retries.set(key, { attempts: 3, next: Infinity });
      return;
    }
    cache.set(key, { group, bytes });
    group.visible = false;
    if (optimized) group.updateMatrixWorld(true);
    else scene.add(group);
    memory += bytes;
    if (loadedOnce.has(key)) reloads++;
    loadedOnce.add(key);
    retries.delete(key);
    overBudget.delete(key);
    planDirty = true;
    installMs += performance.now() - started;
  }

  function warmScene() {
    if (warming || warmDone || warmFailed) return;
    warming = true;
    const started = performance.now();
    void renderer.compileAsync(scene, camera).then(() => {
      if (dead) return;
      shaderMs = performance.now() - started;
      warmDone = true;
      needsPaint = true;
      redraw();
    }).catch(() => {
      if (dead) return;
      warmFailed = true;
      bootWarning = 'No se pudieron preparar los shaders.';
      emit();
    }).finally(() => { warming = false; });
  }

  function draw() {
    frame = 0;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const short = Math.min(width, height), span = index.district.scale;
    const profile = profiles[quality === 'auto' ? autoTier : quality];
    const moving = performance.now() - lastMotion < 180;
    const baseRatio = Math.min(window.devicePixelRatio || 1, optimized ? profile.density : density);
    const ratio = isolation === 'half-resolution' ? 0.5 : comparison ? 1
      : baseRatio * (optimized && quality === 'auto' ? motionDensity : 1);
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      needsPaint = true;
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
    }
    const now = performance.now();
    if (driving && driveCar && road && driveTerrain) {
      const dt = previousDriveFrame ? Math.min(.08, (now - previousDriveFrame) / 1000) : 0;
      previousDriveFrame = now;
      stepDrive(vehicle, keys, dt, road.canOccupy);
      const { x, z, yaw } = vehicle;
      const y = terrainHeight(driveTerrain, x, z);
      driveCar.position.set(x, y + .14, z);
      const forward = terrainHeight(driveTerrain, x - Math.sin(yaw) * 1.2, z - Math.cos(yaw) * 1.2);
      const rear = terrainHeight(driveTerrain, x + Math.sin(yaw) * 1.2, z + Math.cos(yaw) * 1.2);
      driveCar.rotation.set(Math.atan2(forward - rear, 2.4), yaw, 0, 'YXZ');
      driveCar.updateMatrixWorld(true);
      const desired = chasePosition(x, y, z, yaw);
      desired.y = Math.max(desired.y, terrainHeight(driveTerrain, desired.x, desired.z) + 1.4);
      chase.position.lerp(desired, dt ? 1 - Math.exp(-dt * 11) : 1);
      chase.lookAt(x - Math.sin(yaw) * 9, y + 1.2, z - Math.cos(yaw) * 9);
      chase.aspect = width / height;
      chase.updateProjectionMatrix();
      chase.updateMatrixWorld();
      controls.target.set(x, y, z);
      cameraDirty = needsPaint = true;
      lastMotion = now;
      if (keys.size || Math.abs(vehicle.speed) > .04 || chase.position.distanceToSquared(desired) > .0025) redraw();
      else { vehicle.speed = 0; previousDriveFrame = 0; }
    }
    const target = controls.target;
    const planningStarted = performance.now();
    if (!optimized || (cameraDirty && now - previousSelect >= 110)) {
      camera.left = -span * width / short / 2;
      camera.right = -camera.left;
      camera.top = span * height / short / 2;
      camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const activeCamera = driving ? chase : camera;
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(activeCamera.projectionMatrix, activeCamera.matrixWorldInverse));
      if (grid) {
        const elapsed = now - previousSelect;
        velocity.copy(target).sub(selectionTarget).multiplyScalar(elapsed < 350 ? 290 / elapsed : 0).clampLength(0, 230);
        selectionTarget.copy(target);
        const margin = optimized!.margin / Math.sqrt(camera.zoom);
        const found = grid(driving ? chase : camera, frustum, velocity, margin, target);
        choices = found.visible;
        neighbors = found.neighbors.slice(0, 8);
        if (!initial.size) for (const sector of nextEngine ? choices : [...choices, ...neighbors]) {
          for (const asset of sector.horizon) initial.add(asset.url);
        }
      } else {
        choices = sectors.filter(({ box }) => frustum.intersectsBox(box))
          .sort((a, b) => a.box.distanceToPoint(target) - b.box.distanceToPoint(target));
      }
      if (optimized && overBudget.size) overBudget.clear();
      plannedZoom = driving ? 3.2 : camera.zoom;
      planDirty = true;
      cameraDirty = false;
      previousSelect = now;
      selections++;
    } else if (cameraDirty && !planTimer) {
      planTimer = window.setTimeout(() => { planTimer = 0; redraw(); }, Math.max(1, 110 - (now - previousSelect)));
    }
    const overhead = canvas.width * canvas.height * 8 + ktx.bytes + groundBytes;
    const textureBytes = ktx.bytes + groundBytes - groundGeometry;
    const detailScale = profile.detail * (textureBytes > profile.texture * 1024 ** 2 ? 1.15 : 1);
    const budget = Math.max(0, (optimized ? profile.mib * 1024 ** 2 : targetBudget) - overhead);
    if (optimized && staged.size) {
      const next = [...staged].find(([key]) => !detailAssets.has(key) || driving || now - lastMotion > 130);
      if (next) {
        staged.delete(next[0]);
        install(next[0], next[1], budget);
        if (staged.size) redraw();
      } else if (!planTimer) {
        planTimer = window.setTimeout(() => { planTimer = 0; redraw(); }, 135);
      }
    }
    if (!optimized || planDirty) updateStreaming(short, span, budget, detailScale);
    planningMs += performance.now() - planningStarted;
    // Upload the early meshes in small preparation passes while the loading overlay is opaque.
    // Keep the camera and framebuffer unchanged for the first full-resolution frame.
    const preparing = optimized && !boot[6] && !warmDone;
    const viewportScale = preparing ? Math.min(1, 160 / Math.max(width, height)) : 1;
    if (optimized) renderer.setViewport(0, 0, Math.round(width * viewportScale), Math.round(height * viewportScale));
    let submit = 0;
    if (!nextEngine || needsPaint) {
      const started = performance.now();
      renderer.render(scene, driving ? chase : camera);
      submit = performance.now() - started;
      renderMs = submit;
      renderedFrames++;
      needsPaint = false;
    }
    submitMs += submit;
    stalled = submit > 22 ? stalled + 1 : Math.max(0, stalled - 1);
    if (optimized && quality === 'auto' && boot[6] && moving && !comparison) {
      const hadFrame = previousMotionFrame > 0;
      const cadence = now - previousMotionFrame;
      previousMotionFrame = now;
      const targetMs = matchMedia('(pointer: coarse)').matches ? 33 : 18;
      const slow = submit > targetMs || (cadence > targetMs * 1.4 && (nextEngine ? hadFrame : cadence < 150));
      slowMotion = slow ? slowMotion + 1 : Math.max(0, slowMotion - 1);
      if (slowMotion >= 4 && motionDensity > 0.7) {
        motionDensity = motionDensity === 1 ? 0.85 : 0.7;
        slowMotion = 0;
        planDirty = true;
      }
    }
    if (stalled >= 4) density = 0.8;
    else if (!stalled) density = 1.25;
    if (optimized && !boot[6]) {
      initialCount = [...initial].filter((url) => cache.has(url)).length;
      boot[3] = reduced ? snapshot.visibleSectors > 0
        : snapshot.visibleSectors === choices.length && choices.length > 0 && initialCount === initial.size;
      if ((atlasReady || reduced) && groundReady && boot[3] && ((nextEngine ? snapshot.coarseComplete : snapshot.complete) || reduced)) {
        if (reduced && warmFailed) warmDone = true;
        warmScene();
        if (warmDone && preparing) { needsPaint = true; redraw(); }
        if (warmDone && !preparing && renderer.info.render.calls > 0
          && !renderer.getContext().isContextLost() && !releaseFrame) {
          boot[5] = true;
          releaseFrame = requestAnimationFrame(() => {
            releaseFrame = 0;
            if (dead) return;
            if (renderer.getContext().isContextLost()) {
              boot[5] = false;
              bootWarning = 'Se perdió el contexto gráfico durante la preparación.';
              emit();
              return;
            }
            boot[6] = true;
            prepMs = performance.now() - bootStart;
            window.clearTimeout(prepDeadline);
            controls.enabled = true;
            planDirty = true;
            emit();
            redraw();
          });
        }
      }
      emit();
    }
    report({ residentBytes: memory + overhead, geometryResidentBytes: memory + groundGeometry, transferredBytes: transfer,
      drawings: renderer.info.render.calls, triangles: renderer.info.render.triangles, decodeMs: decode,
      buildingsReady: snapshot.visibleSectors > 0, complete: snapshot.complete && groundReady,
      outside: target.x < coverage.min.x || target.x > coverage.max.x || target.z < coverage.min.z || target.z > coverage.max.z,
      exhausted: snapshot.exhausted + Number(groundFailed) + Number(territoryFailed), visibleSectors: snapshot.visibleSectors,
      installMs, shaderMs, submitMs, selections, reloads, prepMs, renderMs, renderedFrames, planningMs,
      internalResolution: [canvas.width, canvas.height], driving: driving ? { speed: vehicle.speed, x: vehicle.x, z: vehicle.z } : undefined, pose: { azimuth: controls.getAzimuthalAngle(),
        pitch: controls.getPolarAngle(), zoom: camera.zoom, target: target.toArray() } });
  }

  function updateStreaming(short: number, span: number, budget: number, detailScale: number) {
    planDirty = false;
    const wanted = new Map<string, Asset>();
    const highQueue: Asset[] = [];
    const lowQueue: Asset[] = [];
    visible.clear();
    let complete = choices.length > 0, coarseComplete = choices.length > 0, visibleSectors = 0;

    const coarseBytes = optimized ? choices.reduce((sum, sector) =>
      sum + sector.horizon.reduce((bytes, asset) => bytes + asset.geometryBytes * 2, 0), 0) : 0;
    let reserved = coarseBytes;
    for (const sector of choices) {
      sector.box.getSize(size);
      const pixels = Math.max(size.x, size.z) * short * plannedZoom / span;
      const detail = pixels >= (fine.has(sector.id) ? 145 : 172) * (optimized ? detailScale : 1) && sector.detail.length > 0;
      if (detail) fine.add(sector.id);
      else fine.delete(sector.id);
      const lodReady = detail && sector.detail.every(({ url }) => cache.has(url));
      const horizonReady = sector.horizon.every(({ url }) => cache.has(url));
      const detailBytes = sector.detail.reduce((sum, asset) => sum + asset.geometryBytes * 2, 0);
      const canRefine = detail && !reduced && (!nextEngine || (boot[6] && isolation !== 'coarse'))
        && reserved + detailBytes < budget;
      if (!horizonReady && !lodReady) coarseComplete = false;
      if (canRefine) reserved += detailBytes;
      for (const asset of sector.horizon) {
        wanted.set(asset.url, asset);
        if (!cache.has(asset.url) && !lodReady && (retries.get(asset.url)?.attempts ?? 0) < 3) lowQueue.push(asset);
      }
      if (canRefine) for (const asset of sector.detail) {
        wanted.set(asset.url, asset);
        if (horizonReady && !cache.has(asset.url)) highQueue.push(asset);
      }
      const active = lodReady && canRefine ? sector.detail : sector.horizon;
      const rendered = active.filter(({ url }) => cache.has(url));
      for (const asset of rendered) visible.add(asset.url);
      if (rendered.length) visibleSectors++;
      if (rendered.length !== active.length || (canRefine && !lodReady)) complete = false;
    }
    if (optimized && !reduced) for (const sector of neighbors) for (const asset of sector.horizon) {
      wanted.set(asset.url, asset);
      if (cache.has(asset.url)) {
        // Resident neighbors can be drawn as soon as Three sees them enter the frustum.
        visible.add(asset.url);
      }
      else if ((retries.get(asset.url)?.attempts ?? 0) < 3) lowQueue.push(asset);
    }
    const fallback = index.landmarks[0]?.fallback;
    if (fallback && !landmarkReady && choices.length) {
      wanted.set(fallback.url, fallback);
      if (cache.has(fallback.url)) visible.add(fallback.url);
      else lowQueue.unshift(fallback);
      if (!reduced) complete = false;
      if (nextEngine && !cache.has(fallback.url)) coarseComplete = false;
    }
    for (const [url, abort] of pending) if (!wanted.has(url)) abort.abort();
    for (const [url, group] of staged) if (!wanted.has(url)) { staged.delete(url); dispose(group); }
    for (const [url, entry] of cache) {
      const active = visible.has(url);
      entry.group.visible = active;
      if (!optimized) continue;
      if (active && entry.group.parent !== scene) { scene.add(entry.group); needsPaint = true; }
      else if (!active && entry.group.parent === scene) { scene.remove(entry.group); needsPaint = true; }
    }
    for (const key of visible) {
      const value = cache.get(key)!;
      cache.delete(key);
      cache.set(key, value);
    }
    evict(0, budget);
    for (const asset of lowQueue) enqueue(asset, budget);
    const hasQueuedCoarse = lowQueue.some(({ url }) => (retries.get(url)?.next ?? 0) <= performance.now());
    if (nextEngine ? !hasQueuedCoarse : lowQueue.length === 0) for (const asset of highQueue) enqueue(asset, budget);
    if (optimized && lowQueue.length === 0 && highQueue.length && !driving && performance.now() - lastMotion < 130 && !planTimer) {
      planTimer = window.setTimeout(() => { planTimer = 0; planDirty = true; redraw(); }, 135);
    }
    window.clearTimeout(retryTimer);
    const nextRetry = Math.min(...[...wanted.keys()].map((url) => retries.get(url))
      .filter((item) => item && item.attempts < 3 && item.next > performance.now()).map((item) => item!.next));
    if (Number.isFinite(nextRetry)) retryTimer = window.setTimeout(() => {
      planDirty = true;
      redraw();
    }, Math.max(1, nextRetry - performance.now()));
    snapshot = { complete, coarseComplete, visibleSectors,
      exhausted: [...wanted.keys()].filter((url) => (retries.get(url)?.attempts ?? 0) >= 3).length };
  }

  const resize = new ResizeObserver(() => { cameraDirty = true; needsPaint = true; redraw(); });
  resize.observe(canvas);

  function reset(requestedZoom: number) {
    controls.target.copy(center);
    camera.position.copy(center).add(eye);
    camera.zoom = requestedZoom;
    camera.updateProjectionMatrix();
    controls.update();
    redraw();
  }
  if (optimized) prepDeadline = window.setTimeout(() => {
    if (dead || boot[6]) return;
    bootWarning = groundFailed ? 'El terreno no está disponible. Puedes reintentar la carga.'
      : 'La preparación excedió el tiempo disponible. Puedes reintentar o entrar con la cobertura básica.';
    emit();
  }, 24_000);
  reset(zoom);
  return {
    reset,
    driveInput(key: string, pressed: boolean) {
      if (pressed) { keys.add(key); redraw(); }
      else keys.delete(key);
    },
    setDriving(enabled: boolean) {
      if (!road || !driveCar || !boot[6]) return false;
      driving = enabled;
      keys.clear();
      driveCar.visible = enabled;
      controls.enabled = !enabled;
      previousDriveFrame = 0;
      if (enabled) Object.assign(vehicle, road.spawn, { speed: 0 });
      else reset(zoom);
      cameraDirty = needsPaint = true;
      redraw();
      return true;
    },
    setQuality(next: Quality) {
      quality = next;
      motionDensity = 1;
      slowMotion = 0;
      overBudget.clear();
      planDirty = true;
      redraw();
    },
    reduce() {
      if (!optimized || groundFailed || !groundReady) return false;
      reduced = true;
      warmFailed ||= warming;
      bootWarning = undefined;
      planDirty = true;
      redraw();
      return true;
    },
    dispose() {
      dead = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(retryTimer);
      window.clearTimeout(planTimer);
      window.clearTimeout(prepDeadline);
      window.clearTimeout(restoreTimer);
      cancelAnimationFrame(releaseFrame);
      for (const group of staged.values()) dispose(group);
      resize.disconnect();
      controls.dispose();
      for (const abort of pending.values()) abort.abort();
      for (const entry of cache.values()) dispose(entry.group, facade);
      dispose(ground);
      contactMask?.dispose();
      facade?.map?.dispose();
      facade?.dispose();
      warmedTexture?.dispose();
      if (optimized) MeshoptDecoder.useWorkers(0);
      ktx.dispose();
      renderer.dispose();
    },
  };
}
