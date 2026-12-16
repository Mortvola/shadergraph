import console from 'node:console';
import { runBrowser } from '../browser.mjs';

const omitFont = {
  // The 3D scene needs no editor font atlas or server.
  name: 'omit-editor-font',
  enforce: 'pre',
  resolveId(id) { if (id.endsWith('/Font')) return '\0font'; },
  load(id) { if (id === '\0font') return 'export const font = {}; export default class Font {}'; },
};

const result = await runBrowser('tests/rendering/builtins.mjs',
  ({ evaluate }) => evaluate('window.verifyBuiltins()'), [omitFont], 'es');
console.log('WebGPU built-in component checks passed', result);
