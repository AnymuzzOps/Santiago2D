import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { authorizeStadiaRequest, safeError, withDeadline } from './providencia-browser-support.mjs';

const [base, out] = process.argv.slice(2);
assert.ok(base && out, 'Uso: measure-engine-lab.mjs URL SALIDA');
const key = process.env.SANTIAGO_STADIA_KEY;
const strictServices = process.env.SANTIAGO_LAB_STRICT === '1';
const browser = await chromium.launch({ channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
  executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const poses = {
  panoramica: '-70.6072,-33.41815,15.82,40.7,-32',
  intermedia: '-70.6072,-33.41815,16.5,40.7,-32',
  cercana: '-70.6072,-33.41815,17.13,40.7,-32',
};
const modes = ['actual', 'A', 'B'];
const profiles = { escritorio: { width: 1240, height: 900 }, movil: { width: 390, height: 844 } };
const results = [];
await mkdir(out, { recursive: true });
const round = (n) => Math.round(n * 10) / 10;
try {
  const devices = Object.entries(profiles).filter(([name]) => !process.env.SANTIAGO_LAB_DEVICE || process.env.SANTIAGO_LAB_DEVICE === name);
  assert.ok(devices.length > 0, 'Perfil inválido');
  for (const [device, viewport] of devices) for (const [name, pose] of Object.entries(poses)) for (const mode of modes) {
    const page = await browser.newPage({ viewport, isMobile: device === 'movil', hasTouch: device === 'movil' });
    const url = new URL(base);
    if (mode === 'actual') {
      url.searchParams.set('camera', pose);
      url.searchParams.set('diagnostico', 'premium');
    } else {
      url.searchParams.set('motor', mode);
      url.searchParams.set('vista', name);
    }
    const sample = { device, view: name, mode };
    results.push(sample);
    try {
      if (key && mode === 'actual') await page.route('https://tiles.stadiamaps.com/**',
        (route) => route.continue({ url: authorizeStadiaRequest(route.request().url(), key) }));
      await page.addInitScript(() => {
        window.addEventListener('santiago-lab-metrics', ({ detail }) => {
          window.sample = detail;
          if (!window.firstDraw && detail.draws > 0) window.firstDraw = performance.now();
        }, true);
        window.addEventListener('santiago-urban-metrics', ({ detail }) => {
          window.currentUrban = detail;
          if (!window.firstDraw && detail.buildings > 0) window.firstDraw = performance.now();
        }, true);
      });
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      if (mode === 'actual') {
        await page.waitForFunction((strict) => {
          const data = document.querySelector('.premium-diagnostics')?.dataset;
          return strict ? data?.vector === 'activa' && data.dem === 'activo' : data && document.querySelector('.maplibregl-canvas');
        }, strictServices, { timeout: 35_000, polling: 200 });
        if (name !== 'panoramica') await page.waitForFunction(() => window.currentUrban?.buildings > 0,
          undefined, { timeout: 30_000, polling: 200 });
      } else {
        await page.waitForFunction((engine) => window.sample?.draws >= (engine === 'A' ? 2 : 5),
          mode, { timeout: 30_000, polling: 200 });
      }
      await page.waitForTimeout(1400);
      const report = await page.evaluate(() => {
        const panel = document.querySelector('.premium-diagnostics')?.dataset;
        return { firstDrawMs: Math.round(window.firstDraw || 0) || null, renderer: window.sample ?? null,
          vector: panel?.vector, dem: panel?.dem, actual: window.currentUrban ?? null,
          observableTransferBytes: performance.getEntriesByType('resource').reduce((sum, event) => sum + event.transferSize, 0) };
      });
      Object.assign(sample, report);
      const session = await page.context().newCDPSession(page);
      const screenshot = await withDeadline(() => session.send('Page.captureScreenshot', {
        format: 'jpeg', quality: 85, optimizeForSpeed: true,
      }), 60_000, 'captura');
      await writeFile(join(out, `${device}-${name}-${mode}.jpg`), Buffer.from(screenshot.data, 'base64'));
      const canvas = page.locator(mode === 'actual' ? '.maplibregl-canvas' : '.engine-lab canvas');
      const box = await canvas.boundingBox();
      assert.ok(box);
      const x = box.x + box.width * 0.43, y = Math.min(viewport.height * 0.64, box.y + box.height * 0.50);
      await withDeadline(() => page.evaluate(() => new Promise((ready) => requestAnimationFrame((first) => {
        window.frameRun = new Promise((resolve) => {
          const delays = [];
          let previous = first;
          function frame(time) {
            delays.push(time - previous);
            previous = time;
            if (time - first < 1200 || delays.length < 3) requestAnimationFrame(frame);
            else resolve(delays.sort((a, b) => a - b));
          }
          requestAnimationFrame(frame);
        });
        ready();
      }))), 15_000, 'primer cuadro de gesto');
      if (device === 'movil') {
        const touch = (type, points) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points });
        await touch('touchStart', [{ x, y }]);
        for (let i = 1; i <= 12; i++) {
          await touch('touchMove', [{ x: x + i * 4, y }]);
          await page.waitForTimeout(60);
        }
        await touch('touchEnd', []);
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let i = 1; i <= 12; i++) {
          await page.mouse.move(x + i * 7, y);
          await page.waitForTimeout(60);
        }
        await page.mouse.up();
      }
      const intervals = await withDeadline(() => page.evaluate(() => window.frameRun), 20_000, 'intervalos RAF');
      sample.gesture = { samples: intervals.length, medianMs: round(intervals[Math.floor(intervals.length / 2)]),
        p95Ms: round(intervals[Math.ceil(intervals.length * 0.95) - 1]) };
    } catch (error) {
      sample.error = safeError(error, key);
      process.exitCode = 1;
    } finally { await page.context().close(); }
  }
} finally {
  await writeFile(join(out, 'mediciones.json'), JSON.stringify({ renderer: 'Chromium SwiftShader', version: browser.version(), results }, null, 2));
  await browser.close();
}
