import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { withDeadline } from './providencia-browser-support.mjs';

const manifest = JSON.parse(await readFile('dist/experimentos/ciudad/b7-index.json'));
await mkdir('cobertura', { recursive: true });
const browser = await chromium.launch({ channel: 'chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const report = { chromium: browser.version(), expansion: manifest.territory.extension };
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 790 } });
  const renderedAssets = new Set();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (response.ok() && /\/(extension-.*\.glb|territory-ground\.glb)$/.test(path)) renderedAssets.add(path);
  });
  await page.addInitScript(() => {
    addEventListener('santiago-lab-metrics', ({ detail }) => { window.sceneAudit = detail; });
  });
  await page.goto('http://127.0.0.1:4173/Santiago2D/?motor=B7&diagnostico=1&calidad=medio', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.sceneAudit?.prepMs > 0, undefined, { timeout: 30_000 });
  const initial = await page.evaluate(() => window.sceneAudit);
  const bounds = await page.locator('canvas').boundingBox();
  assert.ok(bounds);
  for (let step = 0; step < 4; step++) {
    const y = bounds.y + (0.43 + step * 0.04) * bounds.height;
    await page.mouse.move(bounds.x + 0.31 * bounds.width, y);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 0.68 * bounds.width, y + 0.10 * bounds.height, { steps: 12 });
    await page.mouse.up();
    if (renderedAssets.size >= 6) break;
  }
  await page.waitForFunction(() => window.sceneAudit?.buildingsReady && window.sceneAudit.visibleSectors > 2);
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(({name}) => /\/extension-[^/]*\.glb$/.test(new URL(name).pathname)));
  const later = await page.evaluate(() => window.sceneAudit);
  assert.notDeepEqual(later.pose.target, initial.pose.target);
  const cdp = await page.context().newCDPSession(page);
  const { data } = await withDeadline(() => cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 86 }),
    30_000, 'Captura de Santiago Next');
  await writeFile('cobertura/B7-extension.jpg', Buffer.from(data, 'base64'));
  report.initial = initial;
  report.afterPan = later;
  report.assets = [...renderedAssets];
  report.errors = errors;
  assert.ok(report.assets.some((path) => path.endsWith('/territory-ground.glb')));
  assert.ok(report.assets.some((path) => path.includes('/extension-')));
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ expansion: report.expansion, responseCount: report.assets.length, sectors: [initial.visibleSectors, later.visibleSectors],
    prepMs: initial.prepMs }));
} finally {
  await writeFile('cobertura/cobertura.json', JSON.stringify(report, null, 2));
  await browser.close();
}
