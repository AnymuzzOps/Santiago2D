import {
  AmbientLight, Box3, Color, DirectionalLight, Frustum, Group, HemisphereLight, IcosahedronGeometry,
  InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, MeshStandardMaterial, Object3D,
  OrthographicCamera, PlaneGeometry, Scene, Texture, Vector3, WebGLRenderer,
} from 'three';
import { geometryBytes } from './geometry-memory';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { labUrl, type Chunk, type Lab, type Metrics, type Navigation } from './contracts';

const maxBytes = 12 * 1024 ** 2;
const maxChunks = 30;

function release(group: Group) {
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
  resources.forEach((item) => item.dispose());
}

type Terrain = { size: number; bounds: number[]; heights: number[] };

async function payload(response: Response) {
  if (!response.ok) throw new Error('Sector no disponible');
  const bytes = await response.arrayBuffer();
  const signature = new Uint8Array(bytes, 0, 2);
  if (signature[0] !== 0x1f || signature[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export function startRealtime(canvas: HTMLCanvasElement, lab: Lab, metrics: (value: Metrics) => void, fail: () => void) {
  const comparison = new URLSearchParams(location.search).get('comparar') === '1';
  const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const scene = new Scene();
  scene.background = new Color('#22282a');
  const camera = new OrthographicCamera(-1, 1, 1, -1, 1, 3000);
  const center = new Vector3(lab.origin[0], lab.targetHeight, lab.origin[1]);
  const eye = new Vector3(150, 330, 240).normalize().multiplyScalar(950);
  camera.position.copy(center).add(eye);
  camera.lookAt(center);
  camera.updateMatrixWorld();
  const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const sun = new DirectionalLight('#fff0d5', 2.5);
  sun.position.set(-30, 42, -30);
  scene.add(sun, new HemisphereLight('#dce8f2', '#a88c74', 1.4), new AmbientLight('#fff0da', 0.12));
  const fallback = new Group();
  if (!lab.available.terrain) {
    const plane = new Mesh(new PlaneGeometry(1400, 1400), new MeshStandardMaterial({ color: '#a99b81' }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(center.x, -0.35, center.z);
    fallback.add(plane);
    scene.add(fallback);
  }

  const loader = new GLTFLoader();
  const decoded = new Map<string, { group: Group; bytes: number; geometry: number }>();
  const pending = new Map<string, AbortController>();
  const failed = new Set<string>();
  const visible = new Set<string>();
  const ground = new Group();
  scene.add(ground);
  const setup = new AbortController();
  let transfer = 0, decodeMs = 0;
  let groundReady = false;
  let sceneGeometry = 0;
  let groundGeometry = 0;
  let memory = 0;
  let frame = 0;
  let disposed = false;
  let density = 1;
  let slow = 0;
  let nav: Navigation = { x: 0, y: 0, zoom: 1 };
  const redraw = () => { if (!disposed && !frame) frame = requestAnimationFrame(draw); };

  if (lab.available.terrain) {
    void Promise.all([
      fetch(labUrl + 'environment.glb', { signal: setup.signal }).then(payload).then((bytes) => loader.parseAsync(bytes, labUrl)),
      fetch(labUrl + 'environment.json', { signal: setup.signal }).then((response) => response.json()),
    ]).then(([asset, data]) => {
      if (disposed) { release(asset.scene); return; }
      ground.add(asset.scene);
      groundReady = true;
      const terrain = data.terrain as Terrain;
      const [west, north, east, south] = terrain.bounds;
      const trees = (data.trees as [number, number][]).filter(([x, z]) => x >= west && x <= east && z >= north && z <= south).slice(0, 500);
      if (trees.length) {
        const crowns = new InstancedMesh(new IcosahedronGeometry(1, 1), new MeshLambertMaterial({ color: '#596c36' }), trees.length);
        const matrix = new Object3D();
        trees.forEach(([x, z], index) => {
          const col = Math.round((x - west) / (east - west) * (terrain.size - 1));
          const row = Math.round((z - north) / (south - north) * (terrain.size - 1));
          const height = 4 + (index % 7) * 0.34;
          matrix.position.set(x, terrain.heights[row * terrain.size + col] + height * 0.69, z);
          matrix.scale.set(height * 0.24, height * 0.36, height * 0.21);
          matrix.updateMatrix();
          crowns.setMatrixAt(index, matrix.matrix);
        });
        crowns.computeBoundingSphere();
        ground.add(crowns);
      }
      groundGeometry = geometryBytes(ground);
      redraw();
    }).catch(() => { if (!disposed) fail(); });
  }

  function load(key: string, chunk: Chunk) {
    if (decoded.has(key) || failed.has(key) || pending.has(key) || pending.size >= 3) return;
    const controller = new AbortController();
    pending.set(key, controller);
    void fetch(labUrl + key, { signal: controller.signal }).then(payload).then(async (bytes) => {
      transfer += chunk.transferBytes;
      if (controller.signal.aborted) return;
      const started = performance.now();
      const { scene: geometry } = await loader.parseAsync(bytes, labUrl);
      decodeMs += performance.now() - started;
      if (controller.signal.aborted || disposed) { release(geometry); return; }
      const size = geometryBytes(geometry);
      sceneGeometry += size;
      decoded.set(key, { group: geometry, bytes: chunk.decodedBytes, geometry: size });
      memory += chunk.decodedBytes;
      geometry.visible = false;
      scene.add(geometry);
    }).catch(() => { if (!controller.signal.aborted) { failed.add(key); fail(); } })
      .finally(() => { pending.delete(key); redraw(); });
  }

  const sectors = new Map<string, { bounds: Box3; low: Chunk[]; high: Chunk[] }>();
  for (const [tier, chunks] of [['low', lab.low], ['high', lab.high]] as const) {
    for (const chunk of chunks) {
      const sector = sectors.get(chunk.cell) ?? { bounds: new Box3(), low: [], high: [] };
      sector.bounds.expandByPoint(new Vector3(...chunk.bounds[0]));
      sector.bounds.expandByPoint(new Vector3(...chunk.bounds[1]));
      sector[tier].push(chunk);
      sectors.set(chunk.cell, sector);
    }
  }
  const fine = new Set<string>();
  const projection = new Matrix4();
  const frustum = new Frustum();
  const dimensions = new Vector3();
  function draw() {
    frame = 0;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const short = Math.min(width, height);
    const span = lab.scale / nav.zoom;
    const target = center.clone().addScaledVector(right, nav.x * lab.scale).addScaledVector(up, -nav.y * lab.scale);
    camera.position.copy(target).add(eye);
    camera.lookAt(target);
    camera.left = -span * width / short / 2;
    camera.right = -camera.left;
    camera.top = span * height / short / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    const choices = Array.from(sectors.entries())
      .filter(([, sector]) => frustum.intersectsBox(sector.bounds))
      .sort(([, a], [, b]) => a.bounds.distanceToPoint(target) - b.bounds.distanceToPoint(target));
    const wanted = new Set<string>();
    visible.clear();
    let bytes = 0;
    let complete = true;
    let count = 0;
    for (const [cell, sector] of choices) {
      // Screen-space envelope; hysteresis keeps existing assets while panning.
      sector.bounds.getSize(dimensions);
      const pixels = Math.max(dimensions.x, dimensions.z) * short / span;
      const high = pixels >= (fine.has(cell) ? 145 : 172) && sector.high.length > 0;
      if (high) fine.add(cell);
      else fine.delete(cell);
      const targetChunks = high ? sector.high : sector.low;
      const required = targetChunks.reduce((sum, chunk) => sum + chunk.decodedBytes, 0);
      if (bytes + required > maxBytes || count + targetChunks.length > maxChunks) continue;
      bytes += required;
      count += targetChunks.length;
      const useHigh = high && sector.high.every(({ name }) => decoded.has('lod2/' + name));
      for (const chunk of targetChunks) {
        const key = `lod${high ? 2 : 1}/${chunk.name}`;
        wanted.add(key);
        load(key, chunk);
      }
      for (const chunk of useHigh ? sector.high : sector.low) {
        const key = `lod${useHigh ? 2 : 1}/${chunk.name}`;
        wanted.add(key);
        if (decoded.has(key)) visible.add(key);
        else load(key, chunk);
      }
    }
    for (const [key, controller] of pending) if (!wanted.has(key)) controller.abort();
    for (const [key, entry] of decoded) entry.group.visible = visible.has(key);
    for (const key of visible) {
      const entry = decoded.get(key)!;
      decoded.delete(key);
      decoded.set(key, entry);
    }
    for (const [key, entry] of decoded) {
      if (memory <= maxBytes && decoded.size <= 30) break;
      if (visible.has(key)) continue;
      scene.remove(entry.group);
      release(entry.group);
      decoded.delete(key);
      memory -= entry.bytes;
      sceneGeometry -= entry.geometry;
    }
    const ratio = comparison ? 1 : Math.min(window.devicePixelRatio || 1, density);
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
    }
    const started = performance.now();
    renderer.render(scene, camera);
    if (performance.now() - started > 19) slow++;
    else slow = Math.max(0, slow - 1);
    if (slow > 4) density = 0.75;
    else if (!slow) density = 1.25;
    metrics({ residentBytes: memory, geometryResidentBytes: sceneGeometry + groundGeometry, transferredBytes: transfer,
      draws: renderer.info.render.calls, triangles: renderer.info.render.triangles, buildingsReady: visible.size > 0,
      complete: complete && visible.size > 0 && (groundReady || !lab.available.terrain), decodeMs });
  }

  const resize = new ResizeObserver(redraw);
  resize.observe(canvas);
  redraw();
  return {
    update(next: Navigation) { nav = next; redraw(); },
    dispose() {
      disposed = true;
      setup.abort();
      cancelAnimationFrame(frame);
      resize.disconnect();
      for (const controller of pending.values()) controller.abort();
      for (const entry of decoded.values()) release(entry.group);
      release(ground);
      release(fallback);
      renderer.dispose();
    },
  };
}
