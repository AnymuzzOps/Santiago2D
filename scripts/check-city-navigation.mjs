import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const [base, output] = process.argv.slice(2);
assert.ok(base && output, 'Uso: check-city-navigation.mjs URL INFORME');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
  channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function initialize(page) {
  await page.addInitScript(() => window.addEventListener('santiago-lab-metrics', ({ detail }) => {
    if (detail.mode === 'B6') window.city = detail;
  }, true));
  const url = new URL(base);
  url.searchParams.set('motor', 'B6');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.city?.buildingsReady, undefined, { timeout: 22_000 });
  const box = await page.locator('.engine-lab canvas').boundingBox();
  assert.ok(box);
  return { x: box.x + box.width * 0.55, y: box.y + box.height * 0.52 };
}

try {
  const desktop = await browser.newPage({ viewport: { width: 1240, height: 900 } });
  let rejected;
  let retried = 0, halo = 0;
  await desktop.route('**/horizon-*.glb', (route) => {
    const url = route.request().url();
    if (!rejected) {
      rejected = url;
      return route.fulfill({ status: 503 });
    }
    if (url === rejected) retried++;
    return route.continue();
  });
  desktop.on('response', (item) => { if (/\/halo-.*\.glb$/.test(item.url()) && item.ok()) halo++; });
  const { x, y } = await initialize(desktop);
  await desktop.waitForFunction(() => window.city?.complete, undefined, { timeout: 24_000, polling: 120 });
  assert.ok(retried >= 1);
  assert.ok(halo > 0);

  const original = await desktop.evaluate(() => window.city.pose);
  await desktop.mouse.move(x, y);
  await desktop.mouse.down({ button: 'right' });
  await desktop.mouse.move(x + 106, y + 36, { steps: 6 });
  await desktop.mouse.up({ button: 'right' });
  await desktop.waitForFunction((pose) => window.city?.pose.azimuth !== pose.azimuth
    && window.city?.pose.pitch !== pose.pitch, original, { timeout: 10_000 });
  const orbit = await desktop.evaluate(() => window.city.pose);
  await desktop.mouse.move(x + 80, y + 10);
  await desktop.mouse.wheel(0, -550);
  await desktop.waitForFunction((pose) => window.city?.pose.zoom > pose.zoom
    && window.city?.pose.target.some((value, axis) => value !== pose.target[axis]), orbit, { timeout: 10_000 });
  const cursor = await desktop.evaluate(() => window.city.pose);
  await desktop.context().close();

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const point = await initialize(mobile);
  const beforeTouch = await mobile.evaluate(() => window.city.pose);
  const session = await mobile.context().newCDPSession(mobile);
  const touches = (half) => [
    { id: 1, x: point.x - half, y: point.y },
    { id: 2, x: point.x + half, y: point.y },
  ];
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touches(24) });
  for (const half of [32, 39, 49, 64]) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touches(half) });
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await mobile.waitForFunction((zoom) => window.city?.pose.zoom > zoom, beforeTouch.zoom, { timeout: 10_000 });
  const touch = await mobile.evaluate(() => window.city.pose);
  const result = { chromium: browser.version(), rejectedAsset: new URL(rejected).pathname,
    retried, haloAssets: halo, original, orbit, cursor, beforeTouch, touch };
  await writeFile(output, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
