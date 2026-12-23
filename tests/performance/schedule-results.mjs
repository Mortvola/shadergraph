import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { reviewSession } from './schedule-checks.mjs';

const [headless,visible,output] = argv.slice(2);
const local = suffix => new URL('rendering-r9.8'+suffix,import.meta.url);
const load = path => JSON.parse(readFileSync(path));
const data = headless ? { ...load(headless),...load(visible) }
  : JSON.parse(gunzipSync(readFileSync(local('.samples.json.gz'))));
const report = { headless: reviewSession(data.headless),visible: reviewSession(data.visible) };
for (const key of ['product','adapter','poses','control']) {
  assert.deepEqual(report.headless[key],report.visible[key],key);
}
if (output) {
  writeFileSync(output+'.samples.json.gz',gzipSync(JSON.stringify(data)),{ flag: 'wx' });
  writeFileSync(output+'.json',JSON.stringify(report,null,2)+'\n',{ flag: 'wx' });
}
if (!headless) assert.deepEqual(report,load(local('.json')));
for (const [display,result] of Object.entries(report)) {
  console.log(display,result.product,result.adapter);
  const rows = [];
  for (const [label,group] of Object.entries(result.summary)) {
    for (const [mode,{ p95,late,longest,drain }] of Object.entries(group)) {
      rows.push({ label,mode,...p95,late,longest,drain });
    }
  }
  console.table(rows);
}
