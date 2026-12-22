import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { join } from 'node:path';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

assert(argv[2], 'Supply a new destination directory');
await mkdir(argv[2]);
const server = editorReads().listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const flags = [argv.includes('--reverse'),argv.includes('--coverage')];
  const { images, ...report } = await runBrowser('tests/performance/indirect-review.mjs',
    async ({ evaluate, product }) => ({
      product, ...await evaluate('window.indirectReview('+flags.join(',')+')'),
    }),
    [omitFont],'es','http://127.0.0.1:'+server.address().port);
  report.hashes = {};
  for (const [key,image] of Object.entries(images)) {
    const bytes = Buffer.from(image.split(',')[1],'base64');
    report.hashes[key] = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(argv[2],key+'.webp'),bytes);
  }
  await writeFile(join(argv[2],'report.json'),JSON.stringify(report,null,2)+'\n');
} finally {
  server.close();
}
