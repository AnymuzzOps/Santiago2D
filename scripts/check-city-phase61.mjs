import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const [base, output] = process.argv.slice(2);
assert.ok(base && output, 'Uso: check-city-phase61.mjs URL INFORME');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
  channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const url = new URL('?motor=B61&comparar=1&calidad=alto', base);
const result = {};
try {
  const context = await browser.newContext({ viewport: { width: 430, height: 850 } });
  const page = await context.newPage();
  await page.goto(url.href);
  await page.waitForFunction(() => document.querySelector('.city-loading')?.classList.contains('is-ready'), undefined, { timeout: 28_000 });
  assert.equal(await page.locator('canvas').getAttribute('inert'), null);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cache = await page.evaluate(async () => {
    const key = (await caches.keys()).find((key) => key.startsWith('santiago2d-b61:'));
    const bucket = await caches.open(key);
    const index = new URL('experimentos/ciudad/index.json', location.href).href;
    const cached = await bucket.match(index);
    if (!cached) throw new Error('No se cacheó el índice');
    await bucket.put(index, new Response('dañado'));
    const response = await fetch(index);
    return { version: (await response.json()).version, entries: (await bucket.keys()).length, index };
  });
  assert.equal(cache.version, 1);
  await page.waitForFunction(async (url) => {
    const stored = await caches.match(url);
    return (await stored?.json().catch(() => null))?.version === 1;
  }, cache.index);
  await context.setOffline(true);
  assert.equal(await page.evaluate(async (path) => (await (await fetch(path)).json()).version, cache.index), 1);
  await context.setOffline(false);
  result.cache = { ...cache, recovered: true, offlineIndex: true };
  for (const value of ['bajo', 'medio', 'alto', 'ultra', 'auto']) await page.locator('select').selectOption(value);
  assert.deepEqual(await page.locator('select option').evaluateAll((values) => values.map((option) => option.value)),
    ['auto', 'bajo', 'medio', 'alto', 'ultra']);
  await context.close();

  const failure = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 430, height: 850 } });
  const test = await failure.newPage();
  let blocked = true;
  await test.route('**/experimentos/ciudad/index.json', (route) => blocked
    ? route.fulfill({ status: 503 }) : route.continue());
  await test.goto(url.href);
  await test.getByRole('button', { name: 'Reintentar' }).waitFor();
  assert.equal(await test.locator('canvas').getAttribute('inert'), '');
  blocked = false;
  await test.getByRole('button', { name: 'Reintentar' }).click();
  await test.waitForFunction(() => document.querySelector('.city-loading')?.classList.contains('is-ready'), undefined, { timeout: 28_000 });
  result.retry = true;
  await test.route('**/facade.ktx2', (route) => route.fulfill({ status: 503 }));
  await test.goto(url.href);
  await test.getByRole('button', { name: 'Entrar en bajo' }).waitFor();
  await test.waitForFunction(() => Number(document.querySelector('progress')?.value) >= 4);
  await test.getByRole('button', { name: 'Entrar en bajo' }).click();
  await test.waitForFunction(() => document.querySelector('.city-loading')?.classList.contains('is-ready'), undefined, { timeout: 28_000 });
  assert.match(await test.locator('p[role=status]').innerText(), /Modo de recuperación/);
  result.reduced = true;
  await failure.close();
} finally {
  await writeFile(output, JSON.stringify({ chromium: browser.version(), ...result }, null, 2));
  await browser.close();
}
