import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { matrix, revisions } from './review-plan.mjs';
import { review } from './review-checks.mjs';

const [dir,output] = argv.slice(2);
const local = suffix => new URL('rendering-r9.9'+suffix,import.meta.url);
const read = path => JSON.parse(readFileSync(path));
function load() {
  const data = {};
  for (const version of Object.keys(revisions)) {
    data[version] = {};
    for (const name of [...matrix,'lifetime']) data[version][name] = read(join(dir,version+'-'+name+'.json'));
  }
  return data;
}
const data = dir ? load() : JSON.parse(gunzipSync(readFileSync(local('.samples.json.gz'))));
const report = review(data);
if (output) {
  writeFileSync(output+'.samples.json.gz',gzipSync(JSON.stringify(data)),{ flag:'wx' });
  writeFileSync(output+'.json',JSON.stringify(report,null,2)+'\n',{ flag:'wx' });
}
if (!dir) assert.deepEqual(report,read(local('.json')));
console.table(Object.entries(report.comparison).map(([key,d]) => {
  const { metrics,late,misses } = report.candidate.results[key];
  return { key,host:metrics.host.p95Ms,gpu:metrics.frame.p95Ms,late,hostDelta:d.host,gpuDelta:d.gpu,
    bytesSaved:d.bytesSaved,normal:misses.normal.join(' '),stress:misses.stress.join(' ') };
}));
