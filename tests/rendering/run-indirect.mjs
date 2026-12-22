import console from 'node:console';
import { omitFont, runBrowser } from '../browser.mjs';

console.log(await runBrowser('tests/rendering/indirect.mjs',
  ({ evaluate }) => evaluate('window.verifyIndirect()'), [omitFont], 'es'));
console.log(await runBrowser('tests/rendering/indirect-management.mjs',
  ({ evaluate }) => evaluate('window.verifyManagement()'), [omitFont], 'es'));
