import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = new URL(process.argv[2] ?? 'https://anymuzzops.github.io/Santiago2D/');
const directory = process.argv[3] ?? 'premium-capturas';
const shots = [
  ['general', '-70.6048,-33.4191,16.25,56,-20', false],
  ['residencial', '-70.6118,-33.4241,17.4,55,-20', false],
  ['torres', '-70.6060,-33.4170,16.85,55,-20', false],
  ['rio-relieve', '-70.6046,-33.4155,16.25,58,-20', false],
  ['movil', '-70.6048,-33.4191,16.25,56,-20', true],
];
const results = [];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: process.env.SANTIAGO_SWIFTSHADER === '1' ? ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] : [],
});
const failures = [];
await mkdir(directory, { recursive: true });
try {
  for (const [name, camera, mobile] of shots) {
    const page = await browser.newPage({
      viewport: mobile ? { width:390,height:844 } : { width:1280,height:800 },
      isMobile: mobile, hasTouch: mobile, reducedMotion:'reduce',
    });
    const errors = [];
    const requests = [];
    page.on('pageerror', ({ name }) => errors.push(name));
    page.on('console', (message) => { if (message.type() === 'error') errors.push('Error de consola'); });
    page.on('response', (response) => {
      const { hostname, pathname } = new URL(response.url());
      if (/\/\d+\/\d+\/\d+(?:\.pbf|\.mvt|\.png)?$/.test(pathname)) {
        requests.push({ host:hostname, path:pathname, status:response.status() });
      }
    });
    await page.addInitScript(() => {
      window.addEventListener('santiago-view', (event) => { window.captureView = event.detail; }, true);
      window.addEventListener('santiago-urban-metrics', (event) => { window.captureMetrics = event.detail; }, true);
    });
    const url = new URL(base);
    url.searchParams.set('camera', camera);
    const row = { name, camera, mobile, modes: {}, requests, errors };
    results.push(row);
    try {
      await page.goto(url.toString(), { timeout:30_000 });
      await page.waitForFunction(() => Boolean(window.captureView));
      const selector = page.getByRole('combobox', { name:'Representación' });
      let initial;
      for (const mode of ['cartografica','diorama','detallada']) {
        await page.evaluate(() => { window.captureMetrics = undefined; });
        await selector.selectOption(mode);
        if (mode === 'detallada') {
          await page.waitForFunction(() => window.captureMetrics?.buildings > 0, { timeout:15_000 }).catch(() => {});
        }
        await page.waitForTimeout(1200);
        const state = await page.evaluate(() => ({ view:window.captureView, metrics:window.captureMetrics ?? null }));
        const view = JSON.stringify([...state.view.center, state.view.zoom, state.view.pitch, state.view.bearing]
          .map((value) => Number(value.toFixed(7))));
        if (initial) assert.equal(view, initial, 'La cámara cambió entre representaciones');
        initial = view;
        const filename = `${name}-${mode}.jpg`;
        await page.screenshot({ path:join(directory, filename), type:'jpeg', quality:88 });
        row.modes[mode] = { filename, ...state };
      }
      const vectorRequests = requests.filter(({path,status}) => /\.(pbf|mvt)$/i.test(path) && status === 200);
      assert.ok(vectorRequests.length && row.modes.detallada.metrics?.buildings > 0, 'Sin respuesta MVT o sin edificios de detalle');
      if (name === 'rio-relieve') {
        assert.ok(requests.some(({path,status}) => path.endsWith('.png') && status === 200), 'Sin respuesta de tile DEM en la toma de relieve');
      }
      assert.deepEqual(errors, [], 'Errores inesperados del navegador');
    } catch (error) {
      row.failure = error.name; // Avoid logging URLs or authenticated query strings.
      failures.push(name);
    }
    await page.close();
  }
} finally {
  await writeFile(join(directory, 'capturas.json'), JSON.stringify({
    host:base.hostname, software:process.env.SANTIAGO_SWIFTSHADER === '1', results, failures,
  }, null, 2));
  await browser.close();
}
if (failures.length) {
  console.error('Capturas incompletas:', failures.join(', '));
  process.exitCode = 1;
}
