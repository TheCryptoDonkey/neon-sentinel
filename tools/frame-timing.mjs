// Measure the seeded combat scene at desktop and phone-sized viewports.
import { chromium } from 'playwright';
import { createServer } from 'vite';

const headed = process.argv.includes('--headed');
const useGpu = process.argv.includes('--gpu');
const gpuArgs = process.platform === 'darwin' ? ['--use-angle=metal'] : [];
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, watch: null },
  logLevel: 'error',
});
let browser;

try {
  await server.listen();
  const { port } = server.httpServer.address();
  const origin = `http://127.0.0.1:${port}`;
  browser = await chromium.launch(useGpu ? {
    channel: 'chrome',
    headless: !headed,
    args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', ...gpuArgs],
  } : { headless: !headed });
  const cdp = await browser.newBrowserCDPSession();
  const { gpu } = await cdp.send('SystemInfo.getInfo');
  console.log(JSON.stringify({ headed, graphics: gpu.featureStatus, browser: browser.version() }));

  for (const [profile, options] of [
    ['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }],
    ['phone portrait', { viewport: { width: 430, height: 932 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ]) {
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    try {
      await context.route('**/*', route => (
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
      ));
      const page = await context.newPage();
      page.on('pageerror', error => console.error(`${profile}: ${error.message}`));
      await page.goto(origin + '/?combat', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.neonSentinelDebugFrame?.().phase === 'playing',
        undefined, { polling: 200, timeout: 45_000 });
      const report = await page.evaluate(async () => {
        const gaps = [];
        const longTasks = [];
        const observer = new PerformanceObserver(list => {
          longTasks.push(...list.getEntries().map(entry => entry.duration));
        });
        await new Promise(resolve => setTimeout(resolve, 2500));
        const before = window.neonSentinelDebugFrame();
        observer.observe({ type: 'longtask' });
        await new Promise(resolve => {
          const finishAt = performance.now() + 8000;
          let previous;
          function sample(now) {
            if (previous !== undefined) gaps.push(now - previous);
            previous = now;
            if (now < finishAt) requestAnimationFrame(sample);
            else resolve();
          }
          requestAnimationFrame(sample);
        });
        observer.disconnect();
        const after = window.neonSentinelDebugFrame();
        if (before.phase !== 'playing' || before.enemiesVisible === 0 || gaps.length < 2) {
          throw new Error(`Combat sampling had ${before.enemiesVisible} enemies and ${gaps.length} frame intervals`);
        }
        gaps.sort((a, b) => a - b);
        const percentile = portion => Number(gaps[Math.ceil(gaps.length * portion) - 1].toFixed(2));
        const canvas = document.querySelector('canvas');
        return {
          wave: [before.wave, after.wave],
          finalPhase: after.phase,
          visibleEnemies: [before.enemiesVisible, after.enemiesVisible],
          backingSize: [canvas.width, canvas.height],
          frames: gaps.length,
          frameMs: { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: percentile(1) },
          longTasks: { count: longTasks.length, maxMs: Math.max(0, ...longTasks) },
        };
      });
      console.log(JSON.stringify({ profile, ...options, ...report }));
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
