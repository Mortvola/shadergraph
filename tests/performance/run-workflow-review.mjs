import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { join } from 'node:path';
import { setInterval, clearInterval } from 'node:timers';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const [directory,destination] = argv.slice(2);
assert(destination,'Supply a reference directory and a new JSON path');
const snapshots = new Map();
for (const photo of [6756,6757,6763]) snapshots.set('/api/review/'+photo,await readFile(join(directory,photo+'.jpg')));
const reads = new Map();
const server = editorReads((path,body) => reads.set(path,hash(body)),snapshots).listen(0,'127.0.0.1');
await once(server,'listening');

async function resident(pid) {
  const { stdout } = await promisify(execFile)('ps',['-axo','pid=,ppid=,rss=']);
  const rows = stdout.trim().split('\n').map(row => row.trim().split(/\s+/).map(Number));
  const sum = id => rows.filter(([,parent]) => parent === id).reduce((n,[child,,rss]) => n+rss+sum(child),0);
  return rows.find(([id]) => id === pid)[2]+sum(pid);
}

try {
  const reverse = argv.includes('--reverse');
  const result = await runBrowser('tests/performance/workflow-review.jsx',async ({ evaluate, product, pid }) => {
    let peakKiB = await resident(pid);
    let samplingError;
    const timer = setInterval(async () => {
      try {
        peakKiB = Math.max(peakKiB,await resident(pid));
      } catch (error) {
        samplingError = error;
      }
    },1000);
    try {
      const trial = await evaluate('window.workflowReview('+reverse+')');
      if (samplingError) throw samplingError;
      return { product, peakKiB, ...trial };
    } finally {
      clearInterval(timer);
    }
  },[omitFont],'es','http://127.0.0.1:'+server.address().port);
  const { images, views, inspection, shadow, ...report } = result;
  report.inputs = hash(JSON.stringify([...reads].sort()));
  report.hashes = Object.fromEntries(Object.entries(images).map(([key,image]) =>
    [key,hash(Buffer.from(image.split(',')[1],'base64'))]));
  const archive = JSON.parse(await readFile('tests/performance/rendering-r6.8.json')).trials[0];
  for (const [key,value] of Object.entries({ views, inspection, shadow, hashes: report.hashes })) {
    assert.deepEqual(value,archive[key],key);
  }
  await writeFile(destination,JSON.stringify(report,null,2)+'\n',{ flag: 'wx' });
} finally {
  server.close();
}
