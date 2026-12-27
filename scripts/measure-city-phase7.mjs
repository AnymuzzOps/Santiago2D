import assert from 'node:assert/strict';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { withDeadline } from './providencia-browser-support.mjs';

const [base, output] = process.argv.slice(2);
assert.ok(base && output, 'Uso: measure-city-phase7.mjs URL DIRECTORIO');
const cameras = (process.env.CAMERAS || 'panoramica,cercana').split(',');
const passes = Number(process.env.PASSES || 2);
const motorNames = (process.env.MOTORS || 'B6,B61,B7').split(',');
const isolate = process.env.ISOLATE === '1';
const viewports = {
  escritorio: { width: 1240, height: 900 },
  movil: { width: 390, height: 844 },
};
const conditions = isolate
  ? ['', 'no-contact', 'no-trees', 'half-resolution', 'coarse', 'legacy-material'].map((knob) => ({ motor: 'B7', knob }))
  : motorNames.map((motor) => ({ motor, knob: '' }));
assert.ok(Number.isInteger(passes) && passes > 0 && passes <= 10, 'PASSES fuera de rango');
assert.ok(cameras.every((camera) => ['panoramica', 'intermedia', 'cercana'].includes(camera)), 'Cámara desconocida');
assert.ok(conditions.every(({ motor }) => ['B6', 'B61', 'B7'].includes(motor)), 'Motor desconocido');
await mkdir(output, { recursive: true });

const launch = {
  executablePath: process.env.CHROMIUM_PATH || undefined,
  channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
  args: process.env.SANTIAGO_GPU === '1' ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
};
const browser = await chromium.launch(launch);
const results = [];
const screenshots = [];
const sceneSelector = '.engine-lab canvas';
const report = { chromium: browser.version(), backend: 'sin identificar', conditions, results, screenshots };

function urlFor(motor, camera, knob) {
  const url = new URL(base);
  for (const [key, value] of Object.entries({ motor, vista: camera, comparar: '1', calidad: 'alto' })) {
    url.searchParams.set(key, value);
  }
  if (knob) url.searchParams.set('aislar', knob);
  return url.href;
}

async function openSession(device) {
  const mobile = device === 'movil';
  const context = await browser.newContext({ viewport: viewports[device], isMobile: mobile, hasTouch: mobile });
  await context.addInitScript(() => {
    performance.setResourceTimingBufferSize(1500);
    const audit = window.audit = { metrics: null, first: 0, ready: 0, full: 0, tasks: [], cache: [], events: 0 };
    window.addEventListener('santiago-lab-metrics', ({ detail }) => {
      if (!detail?.mode) return;
      audit.metrics = detail;
      audit.events++;
      if (!audit.first && detail.buildingsReady) audit.first = performance.now();
      if (!audit.ready && (detail.mode === 'B6' ? detail.buildingsReady : detail.prepMs > 0 || detail.interactive === true)) {
        audit.ready = performance.now();
      }
      if (!audit.full && detail.complete) audit.full = performance.now();
    }, true);
    navigator.serviceWorker?.addEventListener('message', ({ data }) => {
      if (data?.type === 'b61-cache' || data?.type === 'b7-cache') audit.cache.push(data);
    });
    new PerformanceObserver((list) => audit.tasks.push(...list.getEntries().map(({ startTime, duration }) => ({
      startTime, duration,
    })))).observe({ type: 'longtask', buffered: true });
  });
  const page = await context.newPage();
  return { page, context, cdp: await context.newCDPSession(page) };
}

async function waitReady(page, motor) {
  await page.waitForFunction((name) => window.audit.ready > 0 && window.audit.metrics?.mode === name, motor, {
    timeout: 32_000, polling: 100,
  });
  return page.evaluate(() => {
    const { metrics, first, ready, full, tasks, cache } = window.audit;
    const { width, height } = document.querySelector('.engine-lab canvas');
    const resources = performance.getEntriesByType('resource');
    const byType = {};
    for (const resource of resources) {
      const path = new URL(resource.name).pathname.toLowerCase();
      const type = path.split('.').at(-1);
      byType[type] ??= { count: 0, pageObservedBytes: 0, decodedBodyBytes: 0 };
      byType[type].count++;
      byType[type].pageObservedBytes += resource.transferSize;
      byType[type].decodedBodyBytes += resource.decodedBodySize;
    }
    return {
      ...metrics, first, ready, full: full || null, framebuffer: [width, height], byType,
      pageObservedBytes: resources.reduce((sum, entry) => sum + entry.transferSize, 0),
      cacheHitBytes: cache.filter((entry) => entry.hit).reduce((sum, entry) => sum + entry.bytes, 0),
      cacheMissBytes: cache.filter((entry) => !entry.hit).reduce((sum, entry) => sum + entry.bytes, 0),
      longTasks: tasks.filter(({ startTime }) => startTime < ready).length,
      longestTask: Math.max(0, ...tasks.map(({ duration }) => duration)),
    };
  });
}

async function waitSettled(page) {
  const deadline = performance.now() + 9000;
  let previous, stableSince = performance.now();
  do {
    const sample = await page.evaluate(() => {
      const { metrics, full } = window.audit;
      return {
        full,
        complete: metrics.complete,
        pose: metrics.pose,
        drawings: metrics.drawings,
        triangles: metrics.triangles,
        visibleSectors: metrics.visibleSectors,
        residentBytes: metrics.residentBytes,
        renderedFrames: metrics.renderedFrames,
      };
    });
    const signature = JSON.stringify(sample);
    if (signature !== previous) {
      previous = signature;
      stableSince = performance.now();
    }
    const stableMs = performance.now() - stableSince;
    if ((sample.complete && stableMs >= 700) || performance.now() >= deadline) {
      return { ...sample, stableMs, settled: sample.complete && stableMs >= 700 };
    }
    await sleep(250);
  } while (true);
}

async function pan(page) {
  const area = await page.locator(sceneSelector).boundingBox();
  assert.ok(area, 'Canvas sin dimensiones');
  const startX = area.x + area.width * 0.35;
  const startY = area.y + area.height * 0.5;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.evaluate(() => {
    const audit = window.audit;
    const start = performance.now();
    const previousPose = audit.metrics?.pose;
    const previousEvents = audit.events;
    const firstRenderedFrame = audit.metrics?.renderedFrames;
    const sceneSamples = [];
    let previous = start, empty = 0;
    const frames = [];
    let resolveGesture;
    audit.gesture = new Promise((resolve) => { resolveGesture = resolve; });
    const finish = () => {
      const end = performance.now();
      const sorted = [...frames].sort((a, b) => a - b);
      const percentile = (p) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
      const metrics = audit.metrics;
      resolveGesture({
        fps: frames.length / (end - start) * 1000, p50: percentile(0.50), p95: percentile(0.95),
        durationMs: end - start, frames: frames.length, empty,
        longFrames: frames.filter((value) => value > 50).length,
        longTasks: audit.tasks.filter(({ startTime }) => startTime >= start && startTime <= end).length,
        selections: metrics.selections, reloads: metrics.reloads, residentBytes: metrics.residentBytes,
        drawings: metrics.drawings, triangles: metrics.triangles, previousPose, endPose: metrics.pose,
        metricEvents: audit.events - previousEvents, samplesMs: frames,
        renderedFrames: Number.isFinite(firstRenderedFrame) ? metrics.renderedFrames - firstRenderedFrame : null,
        sceneSamples,
      });
    };
    let lastTick = requestAnimationFrame(function tick(time) {
      if (!audit.metrics?.buildingsReady) empty++;
      const metrics = audit.metrics;
      frames.push(Math.max(0, time - previous));
      sceneSamples.push({
        renderMs: metrics.renderMs, planningMs: metrics.planningMs, internalResolution: metrics.internalResolution,
        drawings: metrics.drawings, triangles: metrics.triangles, residentBytes: metrics.residentBytes,
        visibleSectors: metrics.visibleSectors,
      });
      previous = time;
      lastTick = requestAnimationFrame(tick);
    });
    audit.stop = () => { cancelAnimationFrame(lastTick); finish(); };
  });
  const started = performance.now();
  const steps = 20;
  const duration = 1450;
  for (let step = 1; step <= steps; step++) {
    await sleep(Math.max(0, started + duration * step / steps - performance.now()));
    const fraction = step / steps;
    await page.mouse.move(startX + area.width * 0.26 * fraction, startY + area.height * 0.018 * fraction);
  }
  await page.mouse.up();
  const movement = await withDeadline(() => page.evaluate(() => {
    window.audit.stop();
    return window.audit.gesture;
  }), 16_000, 'Muestras de cámara');
  assert.ok(movement.frames > 1 && movement.metricEvents > 0, 'El gesto no produjo fotogramas de escena');
  if (movement.previousPose?.target && movement.endPose?.target) {
    assert.notDeepEqual(movement.previousPose.target, movement.endPose.target, 'La cámara no se desplazó');
  }
  return movement;
}

async function capture(cdp, file) {
  const { data } = await withDeadline(() => cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 }), 32_000, file);
  await writeFile(join(output, file), Buffer.from(data, 'base64'));
  screenshots.push(file);
}

async function visitPair(pass, device, camera, { motor, knob }, trace) {
  const { page, context, cdp } = await openSession(device);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    for (const visit of (isolate ? ['fria'] : ['fria', 'caliente'])) {
      const row = { pass, device, camera, motor, knob: knob || null, visit };
      results.push(row);
      const useProfile = trace && visit === 'fria';
      try {
        if (useProfile) {
          await cdp.send('Profiler.enable');
          await cdp.send('Profiler.start');
        }
        await page.goto(urlFor(motor, camera, knob), { waitUntil: 'domcontentloaded', timeout: 25_000 });
        row.initial = await waitReady(page, motor);
        row.gestureStart = await waitSettled(page);
        row.pan = await pan(page);
        assert.deepEqual(errors, []);
      } catch (error) {
        row.error = String(error);
        process.exitCode = 1;
      } finally {
        if (useProfile) {
          const { profile } = await cdp.send('Profiler.stop');
          await writeFile(join(output, motor + '.cpuprofile'), JSON.stringify(profile));
        }
        await writeFile(join(output, 'mediciones.json'), JSON.stringify(report, null, 2));
      }
    }
  } finally {
    await context.close();
  }
}

const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const show = (number, precision = 1) => Number.isFinite(number) ? number.toFixed(precision) : '—';

async function writeSummary() {
  const lines = ['## ' + (isolate ? 'Pruebas aisladas de B7' : 'Comparativa B6, B61 y B7'), '',
    'Chromium ' + report.chromium + ' · ' + report.backend, '',
    '| Perfil | Motor | Variante | Visita | n | Navegable ms | RAF fps | p50 ms | p95 ms | Draw calls | Triángulos | MiB residentes |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'];
  for (const device of Object.keys(viewports)) {
    for (const { motor, knob } of conditions) for (const visit of (isolate ? ['fria'] : ['fria', 'caliente'])) {
      const rows = results.filter((item) => item.device === device && item.motor === motor && item.knob === (knob || null)
        && item.visit === visit && !item.error);
      if (!rows.length) continue;
      const value = (reader) => show(median(rows.map(reader)));
      const cells = [device, motor, knob || 'referencia', visit, rows.length, value((r) => r.initial.ready),
        value((r) => r.pan.fps), value((r) => r.pan.p50), value((r) => r.pan.p95), value((r) => r.pan.drawings),
        value((r) => r.pan.triangles), value((r) => r.pan.residentBytes / 1024 ** 2)];
      lines.push('| ' + cells.join(' | ') + ' |');
    }
  }
  lines.push('', 'Los intervalos RAF miden composición observable, no tiempo GPU. B6 usa el primer cuadro con edificios como puerta de navegación.',
    'La transferencia observada por la página y los bytes lógicos del worker se registran por separado en el JSON.');
  const markdown = lines.join('\n') + '\n';
  await writeFile(join(output, 'resumen.md'), markdown);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
}

try {
  const system = await browser.newBrowserCDPSession();
  const { gpu } = await system.send('SystemInfo.getInfo');
  report.backend = gpu.auxAttributes.glRenderer;
  report.gpu = gpu.devices;
  report.software = /swiftshader|llvmpipe|software/i.test(report.backend);
  await system.detach();
  const devices = isolate ? ['escritorio'] : Object.keys(viewports);
  for (let pass = 1; pass <= passes; pass++) {
    const order = pass % 2 ? conditions : conditions.slice().reverse();
    for (const device of devices) {
      for (const camera of cameras) {
        for (const condition of order) {
          const profile = process.env.PROFILE === '1' && !isolate && firstCase(pass, device, camera);
          await visitPair(pass, device, camera, condition, profile);
        }
      }
    }
  }

  // Screenshots are taken in separate contexts to keep browser capture outside the timed visits.
  if (!isolate && process.env.CAPTURE !== '0') for (const device of Object.keys(viewports)) {
    for (const camera of cameras) for (const { motor } of conditions) {
      const { page, context, cdp } = await openSession(device);
      try {
        await page.goto(urlFor(motor, camera, ''), { waitUntil: 'domcontentloaded', timeout: 25_000 });
        if (motor === 'B7' && camera === cameras[0]) {
          const loading = page.locator('.next-city-loading');
          try {
            await loading.waitFor({ state: 'visible', timeout: 3000 });
            await capture(cdp, device + '-carga-B7.jpg');
          } catch (error) {
            report.captureNote = String(error);
          }
        }
        await waitReady(page, motor);
        await waitSettled(page);
        await capture(cdp, [device, camera, motor].join('-') + '.jpg');
      } finally {
        await context.close();
      }
    }
  }
  const probe = await browser.newPage();
  try {
    await probe.goto(base, { waitUntil: 'commit' });
    report.webgpu = await withDeadline(() => probe.evaluate(async () => {
      try {
        const adapter = await navigator.gpu?.requestAdapter();
        return { available: Boolean(adapter), info: adapter ? {
          vendor: adapter.info?.vendor, description: adapter.info?.description,
          isFallbackAdapter: adapter.info?.isFallbackAdapter,
        } : null };
      } catch (error) {
        return { available: false, error: String(error) };
      }
    }), 4500, 'Disponibilidad de WebGPU').catch((error) => ({ available: false, error: String(error) }));
  } finally {
    await probe.close();
  }
} finally {
  await writeFile(join(output, 'mediciones.json'), JSON.stringify(report, null, 2));
  await writeSummary();
  await browser.close();
}

function firstCase(pass, device, camera) {
  return pass === 1 && device === 'escritorio' && camera === cameras[0];
}
