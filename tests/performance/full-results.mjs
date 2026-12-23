import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { reviewAudit, reviewPlayback } from './full-checks.mjs';

const [table, cadence, study, output] = argv.slice(2);
const local = ext => new URL('rendering-r9.7' + ext, import.meta.url);
const read = path => JSON.parse(readFileSync(path));
const data = table ? { ...read(table), ...read(cadence), ...read(study) }
  : JSON.parse(gunzipSync(readFileSync(local('.samples.json.gz'))));
const report = { audit: reviewAudit(data.audit), ...reviewPlayback(data.playback,data.audit),
  cadence: reviewPlayback(data.cadence,data.audit,false) };
const image = Buffer.from(data.audit.image.split(',')[1], 'base64');
if (output) {
  writeFileSync(output + '.samples.json.gz', gzipSync(JSON.stringify(data)), { flag: 'wx' });
  writeFileSync(output + '.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  writeFileSync(output + '.webp', image, { flag: 'wx' });
}
if (!table) {
  assert.deepEqual(report, read(local('.json')));
  assert.deepEqual(image, readFileSync(local('.webp')));
}
console.table(Object.entries(report.summary).map(([mode, r]) => ({ mode, ...r.medianP95, late: r.late })));
console.table(Object.entries(report.cadence.summary).map(([mode, r]) => ({ mode, ...r.medianP95, late: r.late })));
console.log(report.sampling.frame,report.cadence.sampling.interval,report.audit.ms);
