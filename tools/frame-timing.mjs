// Compare release-like builds on the same device. Run this with --headed --gpu
// for native desktop pacing, or connect a physical browser via CDP with
// NEON_FRAME_TIMING_CDP. Both paths isolate a fresh browser context.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build, preview } from 'vite';

const headed = process.argv.includes('--headed');
const useGpu = process.argv.includes('--gpu');
const vector = process.argv.includes('--vector');
const endpoint = process.env.NEON_FRAME_TIMING_CDP;
const port = Number(process.env.NEON_FRAME_TIMING_PORT || 0);
const prebuilt = process.env.NEON_FRAME_TIMING_DIST;
const output = prebuilt || await mkdtemp(join(tmpdir(), 'neon-frame-timing-'));
const gpuArgs = process.platform === 'darwin' ? ['--use-angle=metal'] : [];
const profiles = endpoint
  ? [['physical browser', { viewport: null }]]
  : [
      ['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }],
      ['phone portrait emulation', { viewport: { width: 430, height: 932 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
    ];
const quantiles = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(2));
  return { count: sorted.length, p50: at(0.50), p95: at(0.95), p99: at(0.99), max: at(1) };
};
let server;
let browser;

try {
  if (!prebuilt) {
    await build({ mode: 'frame-timing', build: { outDir: output }, logLevel: 'error' });
  }
  server = await preview({ build: { outDir: output }, preview: { host: '127.0.0.1', port, strictPort: port !== 0 }, logLevel: 'error' });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = endpoint
    ? await chromium.connectOverCDP(endpoint, { isLocal: false })
    : await chromium.launch(useGpu ? {
        channel: 'chrome',
        headless: !headed,
        args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', ...gpuArgs],
      } : { headless: !headed });
  const cdp = await browser.newBrowserCDPSession();
  const { gpu, modelName } = await cdp.send('SystemInfo.getInfo');
  console.log(JSON.stringify({
    headed, hardwareDevice: modelName, graphicsDevices: gpu.devices,
    graphicsStatus: gpu.featureStatus, browser: browser.version(),
  }));

  for (const [profile, options] of profiles) {
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    try {
      await context.route('**/*', route => (
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
      ));
      await context.addInitScript(({ vector }) => {
        if (vector) localStorage.setItem('neonsentinel:visual:v2', JSON.stringify({ tier: 'vector' }));
        const intervals = [];
        const longTasks = [];
        let previous;
        requestAnimationFrame(function sample(now) {
          if (previous !== undefined) intervals.push({ at: now, ms: now - previous });
          previous = now;
          if (intervals.length < 2400) requestAnimationFrame(sample);
        });
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) longTasks.push({ at: entry.startTime, ms: entry.duration });
        }).observe({ type: 'longtask' });
        window.neonTimingBrowser = { intervals, longTasks };
      }, { vector });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.goto(origin + '/?combat&frameTiming', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.neonSentinelFrameTiming?.frames.length > 0, undefined, { timeout: 45_000 });
      const report = await page.evaluate(async () => {
        const first = window.neonSentinelDebugFrame();
        const start = window.neonSentinelFrameTiming.frames[0].at;
        await new Promise(resolve => setTimeout(resolve, 11_000));
        const last = window.neonSentinelDebugFrame();
        const { frames, gpu, gpuStatus } = window.neonSentinelFrameTiming;
        const { intervals, longTasks } = window.neonTimingBrowser;
        return {
          start, first, last, frames, gpu, gpuStatus, intervals, longTasks, hidden: document.hidden,
          viewport: [innerWidth, innerHeight, devicePixelRatio],
          display: [screen.width, screen.height],
          backing: [document.querySelector('#game').width, document.querySelector('#game').height],
        };
      });
      const expected = vector ? 'vector' : 'mesh';
      if (pageErrors.length) throw new Error(`${profile}: ${pageErrors.join('; ')}`);
      if (report.hidden || report.first.wave !== 12 || report.first.enemiesVisible < 9
        || report.last.phase !== 'playing' || report.last.presentation.renderer !== expected) {
        throw new Error(`${profile}: expected visible crowded combat and the ${expected} renderer`);
      }
      const splitAt = report.start + 3000;
      const select = (values, min, max, field) => values.filter(value => value.at >= min && value.at < max).map(value => value[field]);
      const windowStats = (min, max) => {
        const gaps = select(report.intervals, min, max, 'ms');
        return {
          frameMs: quantiles(gaps),
          framesOver50Ms: gaps.filter(gap => gap > 50).length,
          longTasksMs: quantiles(select(report.longTasks, min, max, 'ms')),
          updateMs: quantiles(select(report.frames, min, max, 'updateMs')),
          canvasWorldMs: quantiles(select(report.frames, min, max, 'worldMs')),
          canvasHudMs: quantiles(select(report.frames, min, max, 'hudMs')),
          meshSubmitMs: quantiles(select(report.frames, min, max, 'meshSubmitMs')),
          meshGpuMs: quantiles(select(report.gpu, min, max, 'ms')),
        };
      };
      console.log(JSON.stringify({
        profile, viewport: report.viewport, display: report.display, backing: report.backing,
        enemies: [report.first.enemiesVisible, report.last.enemiesVisible],
        drawCallsAtEnd: report.last.presentation.mesh?.drawCalls,
        renderer: report.last.presentation.renderer, lowCostAtEnd: report.last.presentation.lowCost,
        gpuTimer: report.gpuStatus,
        navigationToFirstUpdateMs: Number(report.start.toFixed(1)),
        cold: windowStats(0, splitAt),
        steady: windowStats(splitAt, splitAt + 8_000),
      }));
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  await server?.close();
  if (!prebuilt) await rm(output, { recursive: true, force: true });
}
