import { Buffer } from 'node:buffer';
import console from 'node:console';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';
import { planarBuild } from './planar-build.mjs';

const result = await runBrowser('tests/rendering/planar.mjs',
  ({ evaluate }) => evaluate('window.planarTest()'), [omitFont, planarBuild], 'es');
if (argv[2]) {
  await mkdir(argv[2], { recursive: true });
  for (const [key, data] of Object.entries(result.images)) {
    await writeFile(join(argv[2], key + '.png'), Buffer.from(data.split(',')[1], 'base64'));
  }
}
console.log(result.report);
