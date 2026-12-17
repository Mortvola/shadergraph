import console from 'node:console';
import { omitFont, runBrowser } from '../browser.mjs';

await runBrowser('tests/rendering/viewport-lifetime.jsx', async ({ evaluate, page }) => {
  console.log(await evaluate('window.exerciseViewport()'));
  await evaluate('new Promise(resolve => setTimeout(resolve, 0))');
  await page('HeapProfiler.collectGarbage');
  console.log(await evaluate('window.checkViewportLifetime()'));
}, [omitFont], 'es');
