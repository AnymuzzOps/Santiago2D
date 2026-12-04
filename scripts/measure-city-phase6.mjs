import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { safeError, withDeadline } from './providencia-browser-support.mjs';

const [base, out] = process.argv.slice(2);
assert.ok(base && out, 'Uso: measure-city-phase6.mjs URL SALIDA');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
  channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
  args: process.env.SANTIAGO_GPU === '1' ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = [];
const profiles = { escritorio: { width: 1240, height: 900 }, movil: { width: 390, height: 844 } };
let renderer;
try {
  const gpu = await browser.newBrowserCDPSession();
  renderer = (await gpu.send('SystemInfo.getInfo')).gpu.auxAttributes.glRenderer;
  await gpu.detach();
  const repetitions = Number(process.env.PASSES || 2);
  for (let pass = 1; pass <= repetitions; pass++) {
    for (const [device, viewport] of Object.entries(profiles)) {
      for (const camera of ['panoramica', 'intermedia', 'cercana']) {
        for (const motor of pass % 2 ? ['B', 'B6'] : ['B6', 'B']) {
          const result = { pass, device, camera, motor };
          results.push(result);
          const mobile = device === 'movil';
          const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
          const failures = [];
          page.on('pageerror', (error) => failures.push(safeError(error)));
          try {
            await page.addInitScript(() => window.addEventListener('santiago-lab-metrics', ({ detail }) => {
              window.labMetrics = detail;
              if (!window.firstContent && detail.buildingsReady) window.firstContent = performance.now();
              if (!window.firstFull && detail.complete) window.firstFull = performance.now();
            }, true));
            const target = new URL(base);
            target.searchParams.set('motor', motor);
            target.searchParams.set('vista', camera);
            target.searchParams.set('comparar', '1');
            await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 25_000 });
            await page.waitForFunction(() => window.firstContent > 0, undefined, { timeout: 22_000, polling: 100 });
            await page.waitForFunction(() => window.firstFull > 0, undefined, { timeout: 14_000, polling: 120 }).catch(() => {});
            result.initial = await page.evaluate(() => ({
              firstMs: Math.round(window.firstContent),
              fullMs: window.firstFull ? Math.round(window.firstFull) : null,
              ...window.labMetrics,
              framebuffer: Array.from(document.querySelectorAll('.engine-lab canvas')).map(({width,height})=>[width,height])[0],
              transferObserved: performance.getEntriesByType('resource').reduce((sum, item) => sum + item.transferSize, 0),
              resources: performance.getEntriesByType('resource').filter(({ name }) => /\.(glb|ktx2|wasm)(\.gz)?$/.test(name)).length,
            }));
            const cdp = await page.context().newCDPSession(page);
            if (pass === 1) {
              const { data } = await withDeadline(() => cdp.send('Page.captureScreenshot', {
                format: 'jpeg', quality: 87, optimizeForSpeed: true,
              }), 60_000, 'Captura');
              await writeFile(join(out, `${device}-${camera}-${motor}.jpg`), Buffer.from(data, 'base64'));
            }
            const box = await page.locator('.engine-lab canvas').boundingBox();
            assert.ok(box);
            const x = box.x + box.width * 0.39, y = box.y + box.height * 0.52;
            await withDeadline(() => page.evaluate(() => new Promise((ready) => requestAnimationFrame((first) => {
              window.panFrames = new Promise((finish) => {
                const times = [];
                let last = first, emptyFrames = 0;
                function tick(now) {
                  times.push(now - last);
                  if (!window.labMetrics?.buildingsReady) emptyFrames++;
                  last = now;
                  if (now - first < 1450 || times.length < 3) requestAnimationFrame(tick);
                  else finish({ times, emptyFrames });
                }
                requestAnimationFrame(tick);
              });
              ready();
            }))), 10_000, 'Primer cuadro del gesto');
            // Use identical panning input. The separate audit below exercises touch orbit.
            await page.mouse.move(x, y);
            await page.mouse.down();
            for (let move = 1; move <= 14; move++) {
              await page.mouse.move(x + box.width * (0.26 * move / 14), y + move * 0.6);
              await page.waitForTimeout(70);
            }
            await page.mouse.up();
            const { times, emptyFrames } = await withDeadline(() => page.evaluate(() => window.panFrames), 20_000, 'Cuadros del gesto');
            times.sort((a, b) => a - b);
            result.pan = { frames: times.length, emptyFrames, p95Ms: Math.round(times[Math.ceil(times.length * 0.95) - 1] * 10) / 10,
              longFrames: times.filter((ms) => ms > 100).length };
            assert.deepEqual(failures, []);
          } catch (error) {
            result.error = safeError(error);
            process.exitCode = 1;
          } finally { await page.context().close(); }
        }
      }
    }
  }
} finally {
  await writeFile(join(out, 'mediciones.json'), JSON.stringify({ chromium: browser.version(), renderer, results }, null, 2));
  await browser.close();
}
