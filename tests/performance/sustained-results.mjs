import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { review } from './sustained-checks.mjs';

const [input, output] = argv.slice(2);
const local = name => new URL(name, import.meta.url);
const raw = input ? readFileSync(input) : gunzipSync(readFileSync(local('rendering-r9.0.samples.json.gz')));
const data = JSON.parse(raw);
const report = review(data.table);
if (output) {
  writeFileSync(output + '.samples.json.gz', gzipSync(JSON.stringify(data)), { flag: 'wx' });
  writeFileSync(output + '.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
if (!input) assert.deepEqual(report, JSON.parse(readFileSync(local('rendering-r9.0.json'))));
console.log(report.product, report.adapter, 'GPU timestamps', report.status);
const rows = [];
for (const [mode, { reference, metrics }] of Object.entries(report.comparisons)) {
  for (const [metric, { noise, forward, reverse, verdict }] of Object.entries(metrics)) {
    rows.push({ mode, reference, metric, noise, forward, reverse, verdict });
  }
}
console.table(rows);
