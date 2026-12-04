import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { withDeadline } from './providencia-browser-support.mjs';

const [base, output] = process.argv.slice(2);
assert.ok(base && output, 'Uso: measure-city-phase61.mjs URL SALIDA');
await mkdir(output, { recursive: true });
const launch = { executablePath: process.env.CHROMIUM_PATH || undefined,
  channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
  args: process.env.SANTIAGO_GPU === '1' ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
const browser = await chromium.launch(launch);
const system = await browser.newBrowserCDPSession();
const { gpu } = await system.send('SystemInfo.getInfo');
await system.detach();
const results = [], viewports = { escritorio: { width: 1240, height: 900 }, movil: { width: 390, height: 844 } };
const cameras = (process.env.CAMERAS || 'panoramica,intermedia,cercana').split(',');
const passes = Number(process.env.PASSES || 2);

async function capture(cdp, file) {
  const { data } = await withDeadline(() => cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 87 }), 30_000, file);
  await writeFile(join(output, file), Buffer.from(data, 'base64'));
}

try {
  for (let pass = 1; pass <= passes; pass++) for (const [device, viewport] of Object.entries(viewports)) {
    for (const camera of cameras) for (const motor of pass % 2 ? ['B6', 'B61'] : ['B61', 'B6']) {
      const context = await browser.newContext({ viewport, isMobile: device === 'movil', hasTouch: device === 'movil' });
      await context.addInitScript(() => {
        window.audit = { metrics: null, tasks: [], cache: [], first: 0, scene: 0 };
        window.addEventListener('santiago-lab-metrics', ({ detail }) => {
          window.audit.metrics = detail;
          if (!window.audit.first && detail.buildingsReady) window.audit.first = performance.now();
          if (!window.audit.scene && (detail.mode === 'B61' ? detail.prepMs > 0 : detail.complete)) window.audit.scene = performance.now();
        }, true);
        navigator.serviceWorker?.addEventListener('message', ({ data }) => {
          if (data.type === 'b61-cache') window.audit.cache.push(data);
        });
        new PerformanceObserver((list) => window.audit.tasks.push(...list.getEntries().map(({ startTime, duration }) =>
          ({ startTime, duration })))).observe({ type: 'longtask', buffered: true });
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const url = new URL(base);
      for (const [key, value] of Object.entries({ motor, vista: camera, comparar: '1', calidad: 'alto' })) url.searchParams.set(key, value);
      try {
        for (const visit of ['fria', 'caliente']) {
          const row = { pass, device, camera, motor, visit };
          results.push(row);
          let profile = false;
          try {
            profile = pass === 1 && camera === cameras[0] && device === 'escritorio' && visit === 'fria';
            if (profile) {
              await cdp.send('Profiler.enable');
              await cdp.send('Profiler.start');
            }
            await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 25_000 });
            if (profile && motor === 'B61') {
              await page.locator('.city-loading').waitFor({ state: 'visible' });
              await capture(cdp, 'pantalla-de-carga.jpg');
            }
            await page.waitForFunction(() => window.audit.scene > 0, undefined, { timeout: 27_000, polling: 100 });
            row.initial = await page.evaluate(() => {
              const { metrics, cache, first, scene, tasks } = window.audit;
              const { width, height } = document.querySelector('.engine-lab canvas');
              return { ...metrics, first, scene, framebuffer: [width, height],
                bytesObserved: performance.getEntriesByType('resource').reduce((sum, row) => sum + row.transferSize, 0),
                cacheHits: cache.filter((row) => row.hit).length, cacheHitBytes: cache.filter((row) => row.hit).reduce((sum, row) => sum + row.bytes, 0),
                cacheMissBytes: cache.filter((row) => !row.hit).reduce((sum, row) => sum + row.bytes, 0),
                longTasks: tasks.filter(({ startTime }) => startTime < scene).length,
                longestTask: Math.max(0, ...tasks.map(({ duration }) => duration)),
              };
            });
            const area = await page.locator('canvas').boundingBox();
            assert.ok(area);
            const [x, y] = [area.x + area.width * 0.37, area.y + area.height * 0.50];
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.evaluate(() => {
              const start = performance.now();
              window.audit.pan = new Promise((resolve) => {
                const frames = [];
                let previous = start, empty = 0;
                function tick(time) {
                  if (!window.audit.metrics?.buildingsReady) empty++;
                  frames.push(time - previous);
                  previous = time;
                  if (time - start < 1550) requestAnimationFrame(tick);
                  else resolve({ frames, empty, start, end: time });
                }
                requestAnimationFrame(tick);
              });
            });
            for (let i = 1; i <= 14; i++) {
              await page.mouse.move(x + area.width * i / 53, y + i * 0.6);
              await page.waitForTimeout(65);
            }
            await page.mouse.up();
            row.pan = await withDeadline(() => page.evaluate(async () => {
              const { frames, empty, start, end } = await window.audit.pan;
              const sorted = [...frames].sort((a, b) => a - b);
              const { metrics, tasks } = window.audit;
              return { fps: frames.length / (end - start) * 1000, p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
                frames: frames.length, empty, longFrames: frames.filter((value) => value > 50).length,
                longTasks: tasks.filter(({ startTime }) => startTime >= start && startTime <= end).length,
                selections: metrics.selections, reloads: metrics.reloads, residentBytes: metrics.residentBytes };
            }), 20_000, 'Paneo');
            assert.deepEqual(errors, []);
          } catch (error) {
            row.error = String(error);
            process.exitCode = 1;
          } finally {
            if (profile) {
              const { profile: data } = await cdp.send('Profiler.stop');
              await writeFile(join(output, `${motor}.cpuprofile`), JSON.stringify(data));
            }
            await writeFile(join(output, 'mediciones.json'), JSON.stringify({ chromium: browser.version(),
              renderer: gpu.auxAttributes.glRenderer, results }, null, 2));
          }
        }
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
