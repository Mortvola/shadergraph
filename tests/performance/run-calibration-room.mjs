import { argv } from 'node:process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { checkFrame } from './calibration-checks.mjs';
import { regions } from './calibration-metrics.mjs';

const [dir,mode] = argv.slice(2);
if (!['original','neutral'].includes(mode)) throw new Error('Supply directory and original or neutral');
const original = mode === 'original';
const hash = data => createHash('sha256').update(data).digest('hex');
const sources = new Map();
if (original) for (const { photo } of regions) {
  const jpeg = await readFile(join(dir,photo+'.jpg'));
  if (!jpeg.includes('ICC_PROFILE')) throw new Error('Missing ICC profile for '+photo);
  sources.set('/api/review/'+photo,jpeg);
}
const reads = new Map();
const server = editorReads((url,bytes) => reads.set(url,hash(bytes)),sources).listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const report = await runBrowser('tests/performance/calibration-room.mjs',async ({ evaluate, product }) => ({
    product, ...await evaluate('window.calibrationRoom('+original+')'),
  }),[omitFont],'es','http://127.0.0.1:'+server.address().port);
  report.inputs = hash(JSON.stringify([...reads].sort()));
  for (const frame of report.frames) {
    const image = report.images[frame.mode+'-'+(frame.i+1)];
    frame.webp = hash(Buffer.from(image.split(',')[1],'base64'));
    checkFrame(frame);
  }
  delete report.images;
  await writeFile(join(dir,mode+'.json'),JSON.stringify(report,null,2)+'\n',{ flag: 'wx' });
} finally {
  server.close();
}
