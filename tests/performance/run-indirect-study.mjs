import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

assert(argv[2], 'Supply a new directory for the indirect study');
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { images, ...report } = await runBrowser('tests/performance/indirect-study.mjs',
    async ({ evaluate, product, jsVersion }) => ({
      product, jsVersion, ...await evaluate('window.indirectStudy(' + (argv[3] === '--reverse') + ')'),
    }),
    [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
  await mkdir(argv[2]);
  for (const [name, image] of Object.entries(images)) {
    await writeFile(join(argv[2], name + '.webp'), Buffer.from(image.split(',')[1], 'base64'));
  }
  await writeFile(join(argv[2], 'report.json'), JSON.stringify(report, null, 2) + '\n');
} finally {
  server.close();
}
