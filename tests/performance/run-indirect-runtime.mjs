import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

assert(argv[2], 'Supply a destination JSON file for the indirect runtime comparison');
const reference = JSON.parse(await readFile(new URL('./rendering-r4.6.json', import.meta.url), 'utf8'));
const study = argv.includes('--management') ? 'managementStudy' : 'runtimeStudy';
const args = [argv[3] === '--reverse', argv.includes('--smoke')];
const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const result = await runBrowser('tests/performance/indirect-runtime.mjs',
    async ({ evaluate, product, jsVersion }) => ({
      product, jsVersion, ...await evaluate('window.' + study + '(' + args.join(',') + ')'),
    }),
    [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
  for (const [i, view] of result.views.entries()) {
    view.hash = createHash('sha256').update(Buffer.from(view.image.split(',')[1], 'base64')).digest('hex');
    delete view.image;
    assert.equal(view.hash, reference.hashes['manual-' + (i + 1)]);
  }
  await writeFile(argv[2], JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
} finally {
  server.close();
}
