import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { authorizeStadiaRequest, withDeadline } from './providencia-browser-support.mjs';

const [before, after, output] = process.argv.slice(2);
assert.ok(before && after && output, 'Uso: compare-providencia.mjs URL_ANTES URL_DESPUÉS SALIDA');
const camera = '-70.6048,-33.4191,16.65,55,-20';
const profiles = { escritorio: { width: 1200, height: 800 }, movil: { width: 390, height: 844 } };
const results = [];
const key = process.env.SANTIAGO_STADIA_KEY;
let referenceHash;
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

async function sampleNavigation(page, session, viewport, mobile) {
  await page.evaluate(() => {
    window.panSamples = new Promise((resolve) => {
      const samples = [];
      let previous;
      const start = performance.now();
      const tick = (now) => {
        if (previous !== undefined) samples.push(now - previous);
        previous = now;
        if (performance.now() - start < 1_500) requestAnimationFrame(tick);
        else resolve(samples);
      };
      requestAnimationFrame(tick);
    });
  });
  const x = Math.round(viewport.width * 0.46), y = Math.round(viewport.height * 0.57);
  const canvas = page.locator('.maplibregl-canvas');
  const bounds = await canvas.boundingBox();
  assert.ok(bounds && x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height);
  const dx = Math.round(viewport.width * 0.16);
  if (mobile) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
  }
  for (let i = 1; i <= 14; i++) {
    const nextX = Math.round(x + dx * i / 14);
    if (mobile) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: nextX, y }] });
    } else {
      await page.mouse.move(nextX, y);
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  if (mobile) await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  else await page.mouse.up();

  const intervals = await withDeadline(() => page.evaluate(() => window.panSamples), 5_000, 'Muestreo de cuadros');
  assert.ok(intervals.length > 0, 'Sin cuadros durante el muestreo de navegación');
  intervals.sort((a, b) => a - b);
  return { frames: intervals.length, medianMs: intervals[Math.floor(intervals.length / 2)],
    p95Ms: intervals[Math.ceil(intervals.length * 0.95) - 1] };
}

try {
  for (const [device, viewport] of Object.entries(profiles)) {
    let referencePose;
    for (const [revision, base] of [['antes', before], ['despues', after]]) {
      const mobile = device === 'movil';
      const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' });
      try {
        if (key) await page.route('https://tiles.stadiamaps.com/**', (route) =>
          route.continue({ url: authorizeStadiaRequest(route.request().url(), key) }));
        await page.addInitScript(() => {
          window.addEventListener('santiago-view', (event) => { window.comparisonPose = event.detail; }, true);
          window.addEventListener('santiago-urban-metrics', (event) => { window.comparisonMetrics = event.detail; }, true);
          window.addEventListener('santiago-premium-diagnostics', (event) => {
            const count = event.detail.detailed;
            if (count !== window.comparisonBuildings) {
              window.comparisonBuildings = count;
              window.comparisonChanged = performance.now();
            }
          }, true);
        });
        const url = new URL(base);
        url.searchParams.set('camera', camera);
        url.searchParams.set('diagnostico', 'premium');
        const started = performance.now();
        const [response] = await Promise.all([
          page.waitForResponse((item) => new URL(item.url()).pathname.endsWith('/premium/r1/buildings.geojson'), { timeout: 30_000 }),
          page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30_000 }),
        ]);
        assert.ok(response.ok());
        const hash = createHash('sha256').update(await response.body()).digest('hex');
        referenceHash ??= hash;
        assert.equal(hash, referenceHash, 'Las dos revisiones deben servir el mismo GeoJSON');
        await page.waitForFunction(() => {
          const panel = document.querySelector('.premium-diagnostics')?.dataset;
          return panel?.source === 'osm' && panel.exclusive === 'true' && Number(panel.buildings) > 0
            && window.comparisonMetrics?.footprintSource === 'osm'
            && performance.now() - window.comparisonChanged > 800;
        }, undefined, { timeout: 45_000, polling: 200 });
        const state = await page.evaluate(() => {
          const panel = document.querySelector('.premium-diagnostics');
          const { center, zoom, pitch, bearing } = window.comparisonPose;
          panel.style.visibility = 'hidden';
          const notice = document.querySelector('.map-notice');
          if (notice) notice.style.visibility = 'hidden';
          return { pose: [...center, zoom, pitch, bearing], vector: panel.dataset.vector, dem: panel.dataset.dem,
            buildings: Number(panel.dataset.buildings), metrics: window.comparisonMetrics };
        });
        referencePose ??= state.pose;
        assert.deepEqual(state.pose, referencePose, 'La cámara cambió entre las dos revisiones');
        const readyMs = Math.round(performance.now() - started);
        const filename = `${device}-${revision}.jpg`;
        const session = await page.context().newCDPSession(page);
        await withDeadline(() => page.evaluate(() => new Promise((done) => {
          requestAnimationFrame(() => requestAnimationFrame(done));
        })), 10_000, 'Espera de cuadros');
        const { data } = await withDeadline(() => session.send('Page.captureScreenshot', {
          format: 'jpeg', quality: 86, optimizeForSpeed: true,
        }), 60_000, 'Captura del compositor');
        await writeFile(join(output, filename), Buffer.from(data, 'base64'));
        const navigation = await sampleNavigation(page, session, viewport, mobile);
        results.push({ device, revision, viewport, filename, readyMs, ...state, navigation });
      } finally {
        await page.context().close();
      }
    }
  }
} finally {
  await writeFile(join(output, 'rendimiento.json'), JSON.stringify({
    chromium: browser.version(), renderer: 'SwiftShader', geojsonSha256: referenceHash, results,
  }, null, 2));
  await browser.close();
}
