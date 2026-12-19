import { Buffer } from 'node:buffer';
import console from 'node:console';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';

const result = await runBrowser('tests/rendering/ssr.mjs',
  ({ evaluate }) => evaluate('window.ssrTest()'), [omitFont], 'es');
if (argv[2]) {
  await mkdir(argv[2], { recursive: true });
  await writeFile(join(argv[2], 'report.json'), JSON.stringify(result.report, null, 2) + '\n');
  for (const [key, data] of Object.entries(result.images)) {
    await writeFile(join(argv[2], key + '.png'), Buffer.from(data.split(',')[1], 'base64'));
  }
}
console.log(result.report);
