import { argv } from 'node:process';
import { once } from 'node:events';
import { join } from 'node:path';
import { readFile,writeFile } from 'node:fs/promises';
import { omitFont,runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { regions } from './calibration-metrics.mjs';

const sources = new Map();
for (const { photo } of regions) {
  const jpeg = await readFile(join(argv[2],photo+'.jpg'));
  if (!jpeg.includes('ICC_PROFILE')) throw new Error('Missing ICC profile for '+photo);
  sources.set('/api/review/'+photo,jpeg);
}
const server = editorReads(undefined,sources).listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const report = await runBrowser('tests/performance/reflection.mjs',
    ({ evaluate }) => evaluate('window.reflectionReferences()'),
    [omitFont],'es','http://127.0.0.1:'+server.address().port);
  await writeFile(join(argv[2],'references.json'),JSON.stringify(report,null,2)+'\n',{ flag: 'wx' });
} finally {
  server.close();
}
