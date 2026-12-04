import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { withDeadline } from './providencia-browser-support.mjs';

const [model, output] = process.argv.slice(2);
assert.ok(model && output, 'Uso: capture-osm2world.mjs preview.glb salida.jpg');
const modelBytes = await readFile(model);
const three = resolve('node_modules/three');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
  channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 850 } });
  await page.route('http://localhost:8089/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/model.glb') return route.fulfill({ contentType: 'model/gltf-binary', body: modelBytes });
    if (path.startsWith('/three/')) {
      const file = resolve(three, path.slice(7));
      if (!file.startsWith(three + sep)) return route.abort();
      return route.fulfill({ contentType: file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', body: await readFile(file) });
    }
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
      <style>body{margin:0;background:#b3b9b8} canvas{display:block}</style>
      <script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
      <script type="module">
      import { Box3, Color, DirectionalLight, HemisphereLight, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three';
      import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
      import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
      import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
      try {
        const width = 1000, height = 850;
        const renderer = new WebGLRenderer({ antialias:true, preserveDrawingBuffer:true });
        renderer.setSize(width,height);
        document.body.append(renderer.domElement);
        const texture = new KTX2Loader().detectSupport(renderer);
        const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(texture);
        const {scene:asset} = await loader.loadAsync('/model.glb');
        const scene = new Scene();
        scene.background = new Color('#b3b9b8');
        scene.add(asset);
        const box = new Box3().setFromObject(asset);
        // OSM2World projects the input bbox center to the origin. Some roads extend well beyond it.
        const center = new Vector3(0, 35, 0);
        const span = 750;
        const camera = new OrthographicCamera(-span * width / height,span * width / height,span,-span,1,span*8);
        camera.position.copy(center).add(new Vector3(150,330,240).normalize().multiplyScalar(span*3));
        camera.lookAt(center);
        const sun = new DirectionalLight('#fff1d8',2.45);
        sun.position.set(-30,42,-30);
        scene.add(sun,new HemisphereLight('#dce9f4','#ad947b',1.35));
        renderer.render(scene,camera);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        window.osmReady = { triangles:renderer.info.render.triangles, draws:renderer.info.render.calls,
          bounds:box.min.toArray().concat(box.max.toArray()) };
      } catch (e) { window.osmFailure = String(e); }
      </script>` });
  });
  await page.goto('http://localhost:8089/');
  await page.waitForFunction(() => window.osmReady || window.osmFailure, undefined, { timeout: 60_000, polling: 180 });
  const result = await page.evaluate(() => ({ ready: window.osmReady, error: window.osmFailure }));
  assert.ok(result.ready, result.error);
  const cdp = await page.context().newCDPSession(page);
  const { data } = await withDeadline(() => cdp.send('Page.captureScreenshot', {
    format: 'jpeg', quality: 88, optimizeForSpeed: true,
  }), 60_000, 'Captura OSM2World');
  await writeFile(output, Buffer.from(data, 'base64'));
  await writeFile(output.replace(/\.jpg$/i, '') + '.capture.json', JSON.stringify({ ...result.ready, modelBytes: modelBytes.length,
    chromium: browser.version(), camera: 'Orthographic, orientation common, centered on the Providencia input bounds' }, null, 2));
} finally { await browser.close(); }
