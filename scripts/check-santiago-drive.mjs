import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.argv[2] ?? 'http://127.0.0.1:4179/Santiago2D/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({ hasTouch: mobile, isMobile: mobile, viewport: mobile
      ? { width: 390, height: 844 } : { width: 1080, height: 760 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.addInitScript(() => addEventListener('santiago-lab-metrics', (event) => { window.drive = event.detail.driving; }));
    await page.goto(new URL('?motor=B8', base).href);
    await page.getByRole('button', { name: 'Conducir', exact: true }).click({ timeout: 35000 });
    await page.waitForFunction(() => window.drive);
    const origin = await page.evaluate(() => window.drive);
    if (mobile) {
      const accelerator = page.getByRole('button', { name: 'Acelerar' });
      const cdp = await page.context().newCDPSession(page);
      const box = await accelerator.boundingBox();
      assert.ok(box);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width/2, y: box.y + box.height/2 }] });
      await page.waitForFunction(() => (window.drive?.speed ?? 0) > .5, undefined, { timeout: 12000 });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.keyboard.down('KeyW');
      await page.waitForFunction((start) => Math.hypot(window.drive.x-start.x,window.drive.z-start.z)>2, origin);
      await page.keyboard.up('KeyW');
      await page.keyboard.down('KeyS');
      await page.waitForFunction(() => window.drive.speed < -.5);
      await page.keyboard.up('KeyS');
    }
    await page.getByRole('button', { name: 'Volver al mapa' }).click();
    await page.waitForFunction(() => !window.drive);
    assert.deepEqual(errors, []);
    console.log(mobile ? 'Conducción táctil verificada' : 'Teclado, reversa y regreso al mapa verificados');
    await page.close();
  }
} finally { await browser.close(); }
