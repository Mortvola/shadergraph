import console from 'node:console';
import { omitFont, runBrowser } from '../browser.mjs';

const result = await runBrowser('tests/inspector/baseline.jsx',
  ({ evaluate }) => evaluate('window.verifyInspector()'), [omitFont], 'es');
console.log('Mounted Inspector checks passed', result);
