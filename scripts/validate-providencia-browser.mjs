import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { containsBounds } from '../src/map/premium/district.ts';
import { checkPremiumRelease } from './check-premium-release.mjs';
import { authorizeStadiaRequest, requestLocation, safeError } from './providencia-browser-support.mjs';

const [base, release, output] = process.argv.slice(2);
const expected = checkPremiumRelease(release);
const marker = join(release, 'validation.json');
const key = process.env.SANTIAGO_STADIA_KEY ?? '';
const devices = {};
const report = { schemaVersion: 1, geojsonSha256: expected.sha256, renderer: 'Chromium SwiftShader', devices };
const errors = [];
await mkdir(output, { recursive: true });
await rm(marker, { force: true });

const recordError = (device, stage, error) => {
  const result = { device, stage, ...safeError(error, key) };
  errors.push(result);
  console.error(`${device} · ${stage}: ${result.name} · ${result.message.split('\n')[0]}`);
};

async function snapshot(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('.premium-diagnostics');
    return { panel: panel ? { ...panel.dataset } : null, text: panel?.innerText,
      view: window.lastMapView ?? null, metrics: window.lastUrbanMetrics ?? null };
  });
}

async function capture(page, cdp, filename, hidePanel = false) {
  const path = join(output, filename);
  try {
    if (hidePanel) await page.locator('.premium-diagnostics').evaluate((element) => {
      element.style.visibility = 'hidden';
    }, undefined, { timeout: 3000 });
    // Read the compositor directly. This avoids Playwright's font and animation waits.
    let timer;
    try {
      const { data } = await Promise.race([
        cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88, fromSurface: true }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Tiempo de espera del compositor')), 12000); }),
      ]);
      await writeFile(path, Buffer.from(data, 'base64'));
    } finally { clearTimeout(timer); }
  } catch {
    await page.screenshot({ path, type: 'jpeg', quality: 88, timeout: 12000, animations: 'disabled' });
  } finally {
    if (hidePanel) await page.locator('.premium-diagnostics').evaluate((element) => {
      element.style.visibility = '';
    }, undefined, { timeout: 3000 }).catch(() => {});
  }
  return filename;
}

let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  for (const device of ['desktop', 'mobile']) {
    const mobile = device === 'mobile';
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1200, height: 800 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    const cdp = await page.context().newCDPSession(page);
    const result = devices[device] = { checks: {}, http: [], failedRequests: [], console: [], captures: [] };
    const add = (target, entry) => { if (target.length < 250) target.push(entry); };
    page.on('console', (message) => {
      if (['warning', 'error'].includes(message.type())) add(result.console, { type: message.type(), ...safeError(message.text(), key) });
    });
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
      window.addEventListener('santiago-view', (event) => { window.lastMapView = event.detail; }, true);
      window.addEventListener('santiago-urban-metrics', (event) => { window.lastUrbanMetrics = event.detail; }, true);
    });
    if (key) await page.route('https://tiles.stadiamaps.com/**', (route) =>
      route.continue({ url: authorizeStadiaRequest(route.request().url(), key) }));

    const check = async (name, run) => {
      try {
        await run();
        result.checks[name] = { ok: true };
        return true;
      } catch (error) {
        recordError(device, name, error);
        result.checks[name] = { ok: false, error: safeError(error, key) };
        return false;
      } finally {
        result.checks[name].state = await snapshot(page).catch(() => null);
      }
    };
    const save = async (label, hidePanel = false) => {
      await check(`captura ${label}`, async () => {
        result.captures.push(await capture(page, cdp, `${device}-${label}.jpg`, hidePanel));
      });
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
        check('cartografía Stadia', () => page.waitForFunction(() => document.querySelector('.premium-diagnostics')?.dataset.vector === 'activa', undefined, { timeout: 45000 })),
        check('OSM y cobertura', async () => {
          await page.waitForFunction((count) => {
            const d = document.querySelector('.premium-diagnostics')?.dataset;
            return d?.source === 'osm' && Number(d.footprints) === count && window.lastMapView?.bounds;
          }, expected.buildings, { timeout: 45000 });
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
          }, undefined, { timeout: 45000 });
          const { panel, metrics } = await snapshot(page);
          result.buildings = Number(panel.buildings);
          result.exclusive = true;
          result.loadMs = Math.round(performance.now() - started);
          result.metrics = metrics;
        }),
        check('DEM', async () => {
          await page.waitForFunction(() => document.querySelector('.premium-diagnostics')?.dataset.dem === 'activo', undefined, { timeout: 45000 });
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
        }, undefined, { timeout: 15000 });
        result.cartography = true;
      });
      await save('cartografica', true);

      await check('respaldo fuera del piloto', async () => {
        await mode.selectOption('detallada', { timeout: 10000 });
        await page.waitForFunction(() => document.querySelector('.premium-diagnostics')?.dataset.source === 'osm', undefined, { timeout: 20000 });
        await page.getByRole('combobox', { name: 'Perspectiva' }).selectOption('panoramic', { timeout: 10000 });
        await page.waitForFunction(() => {
          const d = document.querySelector('.premium-diagnostics')?.dataset;
          return d?.source === 'vector' && d.vector === 'activa' && d.buildings === '0'
            && window.lastMapView?.zoom < 12;
        }, undefined, { timeout: 15000 });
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
      await page.close();
    }
  }
} catch (error) {
  recordError('Chromium', 'ejecución', error);
} finally {
  await browser?.close();
  await writeFile(join(output, 'browser.json'), JSON.stringify({ ...report, errors }, null, 2));
}
if (errors.length) {
  process.exitCode = 1;
} else {
  await writeFile(marker, JSON.stringify(report, null, 2));
  checkPremiumRelease(release, true);
}
