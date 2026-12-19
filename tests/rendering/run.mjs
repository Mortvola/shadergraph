import console from 'node:console';
import { omitFont, runBrowser } from '../browser.mjs';

const result = await runBrowser('tests/rendering/builtins.mjs',
  ({ evaluate }) => evaluate('window.verifyBuiltins()'), [omitFont], 'es');
console.log('WebGPU built-in component checks passed', result);

console.log(await runBrowser('tests/rendering/shader-models.jsx',
  ({ evaluate }) => evaluate('window.checkShaderModels()'), [omitFont], 'es'));

console.log(await runBrowser('tests/rendering/standard-pbr.jsx',
  ({ evaluate }) => evaluate('window.checkStandardPbr()'), [omitFont], 'es'));

console.log(await runBrowser('tests/rendering/background-acceptance.mjs',
  ({ evaluate }) => evaluate('window.verifyBackgroundAcceptance()'), [omitFont], 'es'));
