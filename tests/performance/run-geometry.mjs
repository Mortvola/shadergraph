import console from 'node:console';
import { omitFont, runBrowser } from '../browser.mjs';

const result = await runBrowser('tests/rendering/geometry.mjs', async ({ evaluate, product, jsVersion }) =>
  ({ product, jsVersion, ...await evaluate('window.verifyGeometry()') }), [omitFont], 'es');
console.log('WebGPU geometry baseline', result);
