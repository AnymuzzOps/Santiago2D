import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { checkPremiumRelease } from './check-premium-release.mjs';

const [base, release, output] = process.argv.slice(2);
const expected = checkPremiumRelease(release);
const devices = {};
const report = { schemaVersion: 1, geojsonSha256: expected.sha256, renderer: 'Chromium SwiftShader', devices };
const errors = [];
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  for (const device of ['desktop', 'mobile']) {
    const mobile = device === 'mobile';
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1200, height: 800 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    const result = devices[device] = {};
    let stage = 'carga inicial';
    try {
      await page.addInitScript(() => {
        window.addEventListener('santiago-urban-metrics', (event) => { window.lastUrbanMetrics = event.detail; }, true);
      });
      if (process.env.SANTIAGO_STADIA_KEY) {
        await page.route('https://tiles.stadiamaps.com/**', (route) => {
          const url = new URL(route.request().url());
          url.searchParams.set('api_key', process.env.SANTIAGO_STADIA_KEY);
          return route.continue({ url: url.href });
        });
      }
      page.on('pageerror', () => errors.push(`${device}: error JavaScript`));
      const url = new URL(base);
      url.searchParams.set('diagnostico', 'premium');
      url.searchParams.set('camera', '-70.6048,-33.4191,16.65,55,-20');
      const started = performance.now();
      const [response] = await Promise.all([
        page.waitForResponse((candidate) => new URL(candidate.url()).pathname.endsWith('/premium-preview/buildings.geojson')),
        page.goto(url.href, { timeout: 30_000 }),
      ]);
      assert.ok(response.ok(), 'Respuesta GeoJSON inválida');
      assert.equal(createHash('sha256').update(await response.body()).digest('hex'), expected.sha256, 'GeoJSON servido no coincide con el inventario');
      stage = 'OSM, detalle y DEM';
      await page.waitForFunction((count) => {
        const d = document.querySelector('.premium-diagnostics')?.dataset;
        return d?.source === 'osm' && d.vector === 'activa' && d.exclusive === 'true'
          && d.dem === 'activo' && Number(d.footprints) === count && Number(d.buildings) > 0
          && window.lastUrbanMetrics?.footprintSource === 'osm';
      }, expected.buildings, { timeout: 40_000 });
      const panel = page.getByRole('complementary', { name: 'Diagnóstico premium' });
      result.buildings = Number(await panel.getAttribute('data-buildings'));
      result.exclusive = result.dem = true;
      result.loadMs = Math.round(performance.now() - started);
      result.metrics = await page.evaluate(() => window.lastUrbanMetrics);
      await panel.evaluate((element) => { element.style.visibility = 'hidden'; });
      await page.screenshot({ path: join(output, `${device}-detallada.jpg`), type: 'jpeg', quality: 88 });
      stage = 'cartográfica';
      await page.getByRole('combobox', { name: 'Representación' }).selectOption('cartografica');
      await page.waitForFunction(() => {
        const d = document.querySelector('.premium-diagnostics')?.dataset;
        return d?.source === 'vector' && d.vector === 'activa' && d.buildings === '0';
      });
      result.cartography = true;
      await page.screenshot({ path: join(output, `${device}-cartografica.jpg`), type: 'jpeg', quality: 88 });
      stage = 'respaldo fuera del piloto';
      await page.getByRole('combobox', { name: 'Representación' }).selectOption('detallada');
      await page.waitForFunction(() => document.querySelector('.premium-diagnostics')?.dataset.source === 'osm');
      await page.getByRole('combobox', { name: 'Perspectiva' }).selectOption('panoramic');
      await page.waitForFunction(() => {
        const d = document.querySelector('.premium-diagnostics')?.dataset;
        return d?.source === 'vector' && d.vector === 'activa' && d.buildings === '0';
      });
      result.fallback = true;
    } catch {
      errors.push(`${device}: validación incompleta durante ${stage}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await writeFile(join(output, 'browser.json'), JSON.stringify({ ...report, errors }, null, 2));
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  await writeFile(join(release, 'validation.json'), JSON.stringify(report, null, 2));
  checkPremiumRelease(release, true);
}
