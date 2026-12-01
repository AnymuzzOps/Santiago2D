import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, totalmem } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { containsBounds } from '../src/map/premium/district.ts';
import { checkPremiumRelease } from './check-premium-release.mjs';
import { authorizeStadiaRequest, captureWithRetry, requestLocation, safeError, withDeadline } from './providencia-browser-support.mjs';

const [base, release, output] = process.argv.slice(2);
const expected = checkPremiumRelease(release);
const marker = join(release, 'validation.json');
const key = process.env.SANTIAGO_STADIA_KEY ?? '';
const devices = {};
const report = { schemaVersion: 1, geojsonSha256: expected.sha256, renderer: 'Chromium SwiftShader', devices };
const errors = [];
const captureTimeout = 60_000;
const functionalWait = { timeout: 45_000, polling: 200 };
const requiredChecks = ['GeoJSON y hash', 'cartografía Stadia', 'OSM y cobertura', 'detalle y exclusividad',
  'DEM', 'cartográfica', 'respaldo fuera del piloto'];
await mkdir(output, { recursive: true });
await rm(marker, { force: true });

const recordError = (device, stage, error, category = 'functional') => {
  const result = { device, stage, category, ...safeError(error, key) };
  errors.push(result);
  console.error(`${device} · ${stage}: ${result.name} · ${result.message.split('\n')[0]}`);
};

async function snapshot(page) {
  return withDeadline(() => page.evaluate(() => {
    const panel = document.querySelector('.premium-diagnostics');
    return { panel: panel ? { ...panel.dataset } : null, text: panel?.innerText,
      view: window.lastMapView ?? null, metrics: window.lastUrbanMetrics ?? null };
  }), 5_000, 'Estado de la página');
}

async function frameSample(page) {
  return withDeadline(() => page.evaluate(async () => {
    const canvas = document.querySelector('.maplibregl-canvas');
    if (!canvas?.width || !canvas.height) throw new Error('Canvas MapLibre no disponible');
    const first = await new Promise(requestAnimationFrame);
    const second = await new Promise(requestAnimationFrame);
    return { frameIntervalMs: Math.round(second - first), width: canvas.width, height: canvas.height,
      hidden: document.hidden, contextEvents: window.captureContextEvents };
  }), 10_000, 'Espera de dos cuadros');
}

async function capture(page, filename, evidence, hidePanel) {
  const path = join(output, filename);
  const changePanel = (hidden) => withDeadline(() => page.evaluate((hide) => {
    const panel = document.querySelector('.premium-diagnostics');
    if (!panel) throw new Error('Panel de diagnóstico no disponible');
    panel.style.visibility = hide ? 'hidden' : '';
  }, hidden), 5_000, 'Visibilidad del panel');

  await rm(path, { force: true });
  try {
    if (hidePanel) await changePanel(true);
    const started = performance.now();
    try {
      evidence.render = await frameSample(page);
    } catch (error) {
      evidence.render = { error: safeError(error, key) };
      if (hidePanel) throw error;
    } finally {
      evidence.render.waitMs = Math.round(performance.now() - started);
    }
    const options = { type: 'jpeg', quality: 88 };
    await captureWithRetry([
      ['CDP', async () => {
        const cdp = await withDeadline(() => page.context().newCDPSession(page), 5_000, 'Sesión de captura');
        try {
          const { data } = await withDeadline(() => cdp.send('Page.captureScreenshot', {
            format: 'jpeg', quality: options.quality, fromSurface: true, optimizeForSpeed: true,
          }), captureTimeout, 'Captura del compositor');
          assert.ok(data, 'El compositor devolvió una imagen vacía');
          await writeFile(path, Buffer.from(data, 'base64'));
        } finally {
          // Release the session before attempting screenshot through Playwright.
          await withDeadline(() => cdp.detach(), 5_000, 'Cierre de la sesión de captura').catch((error) => {
            evidence.detachError = safeError(error, key);
          });
        }
      }],
      ['Playwright', async () => {
        await page.screenshot({ ...options, path, timeout: captureTimeout, animations: 'allow' });
      }],
    ], evidence.attempts, key);
  } finally {
    if (hidePanel) await changePanel(false).catch((error) => {
      evidence.restorePanelError = safeError(error, key);
    });
  }
}

async function browserDetails(browser) {
  const details = { version: browser.version(), channel: process.env.CHROMIUM_PATH ? 'external' : 'chromium',
    logicalCpus: availableParallelism(), memoryMiB: Math.round(totalmem() / 2 ** 20) };
  try {
    const cdp = await withDeadline(() => browser.newBrowserCDPSession(), 5_000, 'Sesión de diagnóstico GPU');
    try {
      const { gpu } = await withDeadline(() => cdp.send('SystemInfo.getInfo'), 5_000, 'Diagnóstico GPU');
      details.glRenderer = gpu.auxAttributes?.glRenderer;
      details.gpuFeatures = gpu.featureStatus;
    } finally {
      await withDeadline(() => cdp.detach(), 5_000, 'Cierre del diagnóstico GPU');
    }
  } catch (error) {
    details.gpuError = safeError(error, key);
  }
  return details;
}

let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  report.browser = await browserDetails(browser);
  for (const device of ['desktop', 'mobile']) {
    const mobile = device === 'mobile';
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1200, height: 800 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    const result = devices[device] = { checks: {}, http: [], failedRequests: [], console: [], workers: [],
      visual: { captures: {} } };
    page.on('worker', (worker) => {
      const entry = { url: requestLocation(worker.url()), closed: false };
      add(result.workers, entry);
      worker.on('close', () => { entry.closed = true; });
    });
    const add = (target, entry) => { if (target.length < 250) target.push(entry); };
    page.on('console', (message) => {
      if (['warning', 'error'].includes(message.type())) add(result.console, { type: message.type(), ...safeError(message.text(), key) });
    });
    page.on('crash', () => recordError(device, 'Chromium', new Error('La página de Chromium se cerró inesperadamente')));
    page.on('pageerror', (error) => recordError(device, 'JavaScript', error));
    page.on('response', (response) => {
      const url = requestLocation(response.url());
      if (/stadia|terrarium|buildings\.geojson|\.pbf|\.mvt|geometry\.worker/.test(url) || response.status() >= 400) {
        add(result.http, { url, status: response.status() });
      }
    });
    page.on('requestfailed', (request) => add(result.failedRequests, {
      url: requestLocation(request.url()), ...safeError(request.failure()?.errorText ?? 'Error de red', key),
    }));
    await page.addInitScript(() => {
      window.captureContextEvents = [];
      for (const name of ['webglcontextlost', 'webglcontextrestored']) {
        window.addEventListener(name, () => {
          if (window.captureContextEvents.length < 20) {
            window.captureContextEvents.push({ event: name, ms: Math.round(performance.now()) });
          }
        }, true);
      }
      window.addEventListener('santiago-view', (event) => { window.lastMapView = event.detail; }, true);
      window.addEventListener('santiago-urban-metrics', (event) => { window.lastUrbanMetrics = event.detail; }, true);
    });
    if (key) await page.route('https://tiles.stadiamaps.com/**', (route) =>
      route.continue({ url: authorizeStadiaRequest(route.request().url(), key) }));

    const check = async (name, run) => {
      const started = performance.now();
      try {
        await run();
        result.checks[name] = { ok: true };
        return true;
      } catch (error) {
        recordError(device, name, error);
        result.checks[name] = { ok: false, error: safeError(error, key) };
        return false;
      } finally {
        result.checks[name].ms = Math.round(performance.now() - started);
        result.checks[name].state = await snapshot(page).catch(() => null);
      }
    };
    const save = async (label, hidePanel = false) => {
      const filename = `${device}-${label}.jpg`;
      const evidence = result.visual.captures[label] = { attempts: [] };
      try {
        await capture(page, filename, evidence, hidePanel);
        assert.ok(!evidence.restorePanelError, 'No se pudo restaurar el panel de diagnóstico');
        evidence.ok = true;
        evidence.file = filename;
      } catch (error) {
        recordError(device, `captura ${label}`, error, 'visual');
        evidence.ok = false;
        evidence.error = safeError(error, key);
      }
    };

    try {
      const url = new URL(base);
      url.searchParams.set('diagnostico', 'premium');
      url.searchParams.set('camera', '-70.6048,-33.4191,16.65,55,-20');
      const started = performance.now();
      await check('GeoJSON y hash', async () => {
        const [response] = await Promise.all([
          page.waitForResponse((candidate) => /\/premium(?:-preview|\/r1)\/buildings\.geojson$/.test(new URL(candidate.url()).pathname), { timeout: 30000 }),
          page.goto(url.href, { timeout: 30000, waitUntil: 'domcontentloaded' }),
        ]);
        assert.ok(response.ok(), `Respuesta GeoJSON HTTP ${response.status()}`);
        assert.equal(createHash('sha256').update(await response.body()).digest('hex'), expected.sha256, 'GeoJSON servido no coincide con el inventario');
      });
      // These checks do not mask one another when a provider fails.
      await Promise.all([
        check('cartografía Stadia', () => page.waitForFunction(() => document.querySelector('.premium-diagnostics')?.dataset.vector === 'activa', undefined, functionalWait)),
        check('OSM y cobertura', async () => {
          await page.waitForFunction((count) => {
            const d = document.querySelector('.premium-diagnostics')?.dataset;
            return d?.source === 'osm' && Number(d.footprints) === count && window.lastMapView?.bounds;
          }, expected.buildings, functionalWait);
          const { view } = await snapshot(page);
          assert.ok(containsBounds(expected.inventory.coverage, view.bounds), 'El viewport excede la cobertura OSM');
          assert.ok(Math.abs(view.zoom - 16.65) < 0.01 && Math.abs(view.pitch - 55) < 0.01,
            'La cámara difiere de la pose de validación');
        }),
        check('detalle y exclusividad', async () => {
          await page.waitForFunction(() => {
            const d = document.querySelector('.premium-diagnostics')?.dataset;
            return d?.source === 'osm' && d.exclusive === 'true' && Number(d.buildings) > 0
              && window.lastUrbanMetrics?.footprintSource === 'osm' && window.lastUrbanMetrics?.lod > 0;
          }, undefined, functionalWait);
          const { panel, metrics } = await snapshot(page);
          result.buildings = Number(panel.buildings);
          result.exclusive = true;
          result.loadMs = Math.round(performance.now() - started);
          result.metrics = metrics;
        }),
        check('DEM', async () => {
          await page.waitForFunction(() => document.querySelector('.premium-diagnostics')?.dataset.dem === 'activo', undefined, functionalWait);
          result.dem = true;
        }),
      ]);
      await save('detallada', true);

      const mode = page.getByRole('combobox', { name: 'Representación' });
      await check('cartográfica', async () => {
        await mode.selectOption('cartografica', { timeout: 10000 });
        await page.waitForFunction(() => {
          const d = document.querySelector('.premium-diagnostics')?.dataset;
          return d?.source === 'vector' && d.vector === 'activa' && d.buildings === '0';
        }, undefined, { timeout: 15000, polling: 200 });
        result.cartography = true;
      });
      await save('cartografica', true);

      await check('respaldo fuera del piloto', async () => {
        await mode.selectOption('detallada', { timeout: 10000 });
        await page.waitForFunction(() => document.querySelector('.premium-diagnostics')?.dataset.source === 'osm', undefined, { timeout: 20000, polling: 200 });
        await page.getByRole('combobox', { name: 'Perspectiva' }).selectOption('panoramic', { timeout: 10000 });
        await page.waitForFunction(() => {
          const d = document.querySelector('.premium-diagnostics')?.dataset;
          return d?.source === 'vector' && d.vector === 'activa' && d.buildings === '0'
            && window.lastMapView?.zoom < 12;
        }, undefined, { timeout: 15000, polling: 200 });
        const { view } = await snapshot(page);
        const [lng, lat] = view.center;
        assert.ok(!containsBounds(expected.inventory.coverage, { west: lng, east: lng, south: lat, north: lat }),
          'La cámara de respaldo todavía está dentro de la cobertura OSM');
        result.fallback = true;
      });
    } finally {
      if (Object.values(result.checks).some(({ ok }) => !ok) || errors.some((entry) => entry.device === device)) {
        await save('diagnostico');
      }
      result.functionalOk = requiredChecks.every((name) => result.checks[name]?.ok)
        && !errors.some((entry) => entry.device === device && entry.category === 'functional');
      result.visual.ok = ['detallada', 'cartografica'].every((label) => result.visual.captures[label]?.ok)
        && Object.values(result.visual.captures).every(({ ok }) => ok);
      await page.context().close();
    }
  }
} catch (error) {
  recordError('Chromium', 'ejecución', error);
} finally {
  await browser?.close().catch((error) => recordError('Chromium', 'cierre', error));
  report.functionalOk = ['desktop', 'mobile'].every((device) => devices[device]?.functionalOk)
    && !errors.some(({ category }) => category === 'functional');
  report.visualOk = ['desktop', 'mobile'].every((device) => devices[device]?.visual.ok);
  await writeFile(join(output, 'browser.json'), JSON.stringify({ ...report, errors }, null, 2));
}
if (!report.functionalOk || !report.visualOk) {
  process.exitCode = 1;
} else {
  try {
    await writeFile(marker, JSON.stringify(report, null, 2));
    checkPremiumRelease(release, true);
  } catch (error) {
    await rm(marker, { force: true });
    throw error;
  }
}
