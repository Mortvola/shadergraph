import console from 'node:console';
import { arch, cpus, platform } from 'node:os';
import { omitFont, runBrowser } from '../browser.mjs';

await runBrowser('tests/performance/camera-overlay.jsx', async ({ evaluate, page, product }) => {
  console.log(product, platform(), arch(), cpus()[0].model, '1280x720, median microseconds per frame');
  console.table(await evaluate('window.measureCameraOverlay()'));
  await evaluate('new Promise(resolve => setTimeout(resolve, 0))');
  await page('HeapProfiler.collectGarbage');
  console.log(await evaluate('window.verifyCameraLifetime()'));
}, [omitFont], 'es');
