import {
  Box3, CanvasTexture, Color, DirectionalLight, Fog, Frustum, Group, HemisphereLight, IcosahedronGeometry,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, Object3D, OrthographicCamera,
  PlaneGeometry, Scene, Texture, TOUCH, MOUSE, Vector3, WebGLRenderer,
  type BufferAttribute, type CompressedTexture, type InterleavedBufferAttribute,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

type Asset = { url: string; transferBytes: number; geometryBytes: number };
type Index = { version: number; district: { origin: [number, number]; targetHeight: number; scale: number };
  atlas: { url: string; bytes: number }; environment: { model: string; data: string };
  sectors: { id: string; scope?: string; bounds: [[number, number, number], [number, number, number]]; horizon: Asset[]; detail: Asset[] }[];
  contacts: [number, number, number, number][];
  landmarks: { anchor: [number, number]; url: string; fallback?: Asset }[];
};
type Ground = { terrain: { size: number; bounds: [number, number, number, number]; heights: number[] }; trees: [number, number][] };
type Metrics = { residentBytes: number; transferredBytes: number; drawings: number; triangles: number; decodeMs: number;
  buildingsReady: boolean; complete: boolean; outside: boolean; exhausted: number; visibleSectors: number; pose: { azimuth: number; pitch: number; zoom: number; target: number[] } };
const local = `${import.meta.env.BASE_URL}experimentos/ciudad/`;
const defaultIndex = new URL(local + 'index.json', location.href).href;
const targetBudget = 18 * 1024 ** 2;

function dispose(group: Group, shared?: MeshStandardMaterial) {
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

// Conservative CPU + GPU buffer reservation. Shared atlas and framebuffer are counted separately.
function geometryBytes(group: Group) {
  const buffers = new Set<ArrayBufferLike>();
  function reserve(attribute: BufferAttribute | InterleavedBufferAttribute) {
    const array = 'data' in attribute ? attribute.data.array : attribute.array;
    buffers.add(array.buffer);
  }
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    for (const name of Object.keys(object.geometry.attributes)) reserve(object.geometry.getAttribute(name));
    if (object.geometry.index) reserve(object.geometry.index);
    if (object instanceof InstancedMesh) {
      reserve(object.instanceMatrix);
      if (object.instanceColor) reserve(object.instanceColor);
    }
  });
  return [...buffers].reduce((bytes, buffer) => bytes + buffer.byteLength * 2, 0);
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

function terrainHeight(terrain: Ground['terrain'], x: number, z: number) {
  const [west, north, east, south] = terrain.bounds, edge = terrain.size - 1;
  const gx = Math.max(0, Math.min(edge, (x - west) / (east - west) * edge));
  const gz = Math.max(0, Math.min(edge, (z - north) / (south - north) * edge));
  const col = Math.min(edge - 1, Math.floor(gx)), row = Math.min(edge - 1, Math.floor(gz));
  const u = gx - col, v = gz - row, at = row * terrain.size + col, h = terrain.heights;
  return (h[at] * (1 - u) + h[at + 1] * u) * (1 - v) + (h[at + terrain.size] * (1 - u) + h[at + terrain.size + 1] * u) * v;
}

export async function startCity(canvas: HTMLCanvasElement, signal: AbortSignal, zoom: number, comparison: boolean,
  report: (value: Metrics) => void) {
  const indexUrl = new URL(import.meta.env.VITE_URBAN_SECTOR_INDEX?.trim() || defaultIndex, location.href).href;
  const index = await (await response(indexUrl, signal)).json() as Index;
  if (index.version !== 1 || index.sectors.length === 0) throw new Error('Índice urbano incompatible');
  signal.throwIfAborted();
  const resolve = (path: string) => new URL(path, indexUrl).href;
  const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const scene = new Scene();
  scene.background = new Color('#b3b9b8');
  scene.fog = new Fog('#b3b9b8', 1050, 2200);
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

  const sun = new DirectionalLight('#fff1d8', 2.45);
  sun.position.set(-30, 42, -30);
  scene.add(sun, new HemisphereLight('#dce9f4', '#ad947b', 1.35));
  const ground = new Group();
  scene.add(ground);
  const ktx = new SharedKtx().setWorkerLimit(1).detectSupport(renderer);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx);
  const cache = new Map<string, { group: Group; bytes: number }>();
  const pending = new Map<string, AbortController>();
  const retries = new Map<string, { attempts: number; next: number }>();
  const visible = new Set<string>();
  const fine = new Set<string>();
  const sectors = index.sectors.filter((sector) => !comparison || sector.scope !== 'halo').map((sector) => ({
    ...sector, box: new Box3(new Vector3(...sector.bounds[0]), new Vector3(...sector.bounds[1])),
  }));
  const coverage = new Box3();
  sectors.forEach(({ box }) => coverage.union(box));
  const frustum = new Frustum(), projection = new Matrix4(), size = new Vector3();
  let frame = 0, retryTimer = 0, density = 1, stalled = 0, groundBytes = 0, transfer = 0, decode = 0, memory = 0;
  let groundReady = false, dead = false, groundFailed = false, landmarkReady = false;
  let facade: MeshStandardMaterial | undefined;
  function shareFacade(group: Group) {
    group.traverse((item) => {
      if (!(item instanceof Mesh) || !(item.material instanceof MeshStandardMaterial)
        || item.material.name !== 'Atlas Santiago2D') return;
      const material = item.material;
      if (!facade) facade = material;
      else if (material !== facade) {
        item.material = facade;
        material.map?.dispose();
        material.dispose();
      }
    });
  }
  const redraw = () => { if (!dead && !frame) frame = requestAnimationFrame(draw); };
  controls.addEventListener('change', redraw);

  async function model(path: string, abort: AbortSignal) {
    const bytes = await (await response(resolve(path), abort)).arrayBuffer();
    transfer += bytes.byteLength;
    abort.throwIfAborted();
    const started = performance.now();
    const { scene: group } = await loader.parseAsync(bytes, new URL('.', indexUrl).href);
    decode += performance.now() - started;
    if (abort.aborted) { dispose(group); abort.throwIfAborted(); }
    return group;
  }

  function installGround(world: Group, groundData: Ground) {
    ground.add(world);
    const { terrain, trees } = groundData;
    if (!comparison) {
      // Neutral ground beyond the surveyed mesh. The skyline uses real footprints,
      // with building foundations clamped to the nearest edge elevation.
      const backdrop = new Mesh(new PlaneGeometry(coverage.max.x - coverage.min.x + 350,
        coverage.max.z - coverage.min.z + 350), new MeshLambertMaterial({ color: '#ab977b' }));
      backdrop.rotation.x = -Math.PI / 2;
      backdrop.position.set((coverage.min.x + coverage.max.x) / 2, -0.7, (coverage.min.z + coverage.max.z) / 2);
      ground.add(backdrop);
    }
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
    groundBytes = geometryBytes(ground) + ownedTextureBytes(ground);
    groundReady = true;
    redraw();
    const landmark = index.landmarks[0];
    if (landmark) {
      void model(landmark.url, signal).then((group) => {
        if (dead) { dispose(group); return; }
        const [x, z] = landmark.anchor;
        group.position.set(x, terrainHeight(terrain, x, z), z);
        ground.add(group);
        groundBytes += geometryBytes(group) + ownedTextureBytes(group);
        landmarkReady = true;
        redraw();
      }).catch(() => { redraw(); });
    }
  }

  void Promise.all([model(index.environment.model, signal),
    response(resolve(index.environment.data), signal).then(async (item) => {
      const raw = await item.text();
      transfer += new TextEncoder().encode(raw).length;
      return JSON.parse(raw) as Ground;
    })]).then(([world, data]) => {
    if (dead) dispose(world);
    else installGround(world, data);
  }).catch(() => { groundFailed = true; redraw(); });

  function evict(required: number, budget: number) {
    for (const [key, entry] of cache) {
      if (memory + required <= budget) break;
      if (visible.has(key)) continue;
      scene.remove(entry.group);
      dispose(entry.group, facade);
      cache.delete(key);
      memory -= entry.bytes;
    }
  }

  function enqueue(asset: Asset, budget: number) {
    const key = asset.url;
    const retry = retries.get(key);
    if (cache.has(key) || pending.has(key) || pending.size >= 3 || (retry && (retry.attempts >= 3 || retry.next > performance.now()))) return;
    const abort = new AbortController();
    pending.set(key, abort);
    void model(key, abort.signal).then((group) => {
      if (dead) { dispose(group); return; }
      shareFacade(group);
      const bytes = geometryBytes(group);
      evict(bytes, budget);
      if (memory + bytes > budget) {
        dispose(group, facade);
        retries.set(key, { attempts: 3, next: Infinity });
        return;
      }
      cache.set(key, { group, bytes });
      group.visible = false;
      scene.add(group);
      memory += bytes;
      retries.delete(key);
    }).catch(() => {
      if (!abort.signal.aborted && !dead) {
        const attempts = (retry?.attempts ?? 0) + 1;
        retries.set(key, { attempts, next: performance.now() + (400 * 2 ** (attempts - 1)) });
      }
    }).finally(() => { pending.delete(key); redraw(); });
  }

  function draw() {
    frame = 0;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const short = Math.min(width, height), span = index.district.scale;
    const ratio = comparison ? 1 : Math.min(window.devicePixelRatio || 1, density);
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
    }
    camera.left = -span * width / short / 2;
    camera.right = -camera.left;
    camera.top = span * height / short / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const target = controls.target;
    const choices = sectors.filter(({ box }) => frustum.intersectsBox(box))
      .sort((a, b) => a.box.distanceToPoint(target) - b.box.distanceToPoint(target));
    const wanted = new Map<string, Asset>();
    const highQueue: Asset[] = [];
    const lowQueue: Asset[] = [];
    visible.clear();
    let complete = choices.length > 0, visibleSectors = 0, reserved = 0;
    const overhead = canvas.width * canvas.height * 8 + ktx.bytes + groundBytes;
    const budget = Math.max(0, targetBudget - overhead);
    for (const sector of choices) {
      sector.box.getSize(size);
      const pixels = Math.max(size.x, size.z) * short * camera.zoom / span;
      const detail = pixels >= (fine.has(sector.id) ? 145 : 172) && sector.detail.length > 0;
      if (detail) fine.add(sector.id);
      else fine.delete(sector.id);
      const lodReady = detail && sector.detail.every(({ url }) => cache.has(url));
      const horizonReady = sector.horizon.every(({ url }) => cache.has(url));
      const detailBytes = sector.detail.reduce((sum, asset) => sum + asset.geometryBytes * 2, 0);
      const canRefine = detail && reserved + detailBytes < budget;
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
    const fallback = index.landmarks[0]?.fallback;
    if (fallback && !landmarkReady && choices.length) {
      wanted.set(fallback.url, fallback);
      if (cache.has(fallback.url)) visible.add(fallback.url);
      else lowQueue.unshift(fallback);
      complete = false;
    }
    for (const [url, abort] of pending) if (!wanted.has(url)) abort.abort();
    for (const [url, entry] of cache) entry.group.visible = visible.has(url);
    for (const key of visible) {
      const value = cache.get(key)!;
      cache.delete(key);
      cache.set(key, value);
    }
    evict(0, budget);
    for (const asset of lowQueue) enqueue(asset, budget);
    if (lowQueue.length === 0) for (const asset of highQueue) enqueue(asset, budget);
    window.clearTimeout(retryTimer);
    const nextRetry = Math.min(...[...wanted.keys()].map((url) => retries.get(url))
      .filter((item) => item && item.attempts < 3 && item.next > performance.now()).map((item) => item!.next));
    if (Number.isFinite(nextRetry)) retryTimer = window.setTimeout(redraw, Math.max(1, nextRetry - performance.now()));
    const started = performance.now();
    renderer.render(scene, camera);
    const submit = performance.now() - started;
    stalled = submit > 22 ? stalled + 1 : Math.max(0, stalled - 1);
    if (stalled >= 4) density = 0.8;
    else if (!stalled) density = 1.25;
    report({ residentBytes: memory + overhead, transferredBytes: transfer, drawings: renderer.info.render.calls,
      triangles: renderer.info.render.triangles, decodeMs: decode, buildingsReady: visibleSectors > 0,
      complete: complete && groundReady, outside: target.x < coverage.min.x || target.x > coverage.max.x
        || target.z < coverage.min.z || target.z > coverage.max.z,
      exhausted: [...wanted.keys()].filter((url) => (retries.get(url)?.attempts ?? 0) >= 3).length + Number(groundFailed),
      visibleSectors, pose: { azimuth: controls.getAzimuthalAngle(), pitch: controls.getPolarAngle(),
        zoom: camera.zoom, target: target.toArray() } });
  }

  const resize = new ResizeObserver(redraw);
  resize.observe(canvas);

  function reset(requestedZoom: number) {
    controls.target.copy(center);
    camera.position.copy(center).add(eye);
    camera.zoom = requestedZoom;
    camera.updateProjectionMatrix();
    controls.update();
    redraw();
  }
  reset(zoom);
  return {
    reset,
    dispose() {
      dead = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(retryTimer);
      resize.disconnect();
      controls.dispose();
      for (const abort of pending.values()) abort.abort();
      for (const entry of cache.values()) dispose(entry.group, facade);
      dispose(ground);
      facade?.map?.dispose();
      facade?.dispose();
      ktx.dispose();
      renderer.dispose();
    },
  };
}
