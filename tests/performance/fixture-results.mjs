import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { reviewArena, reviewRooms } from './fixture-checks.mjs';

const [roomFile, arenaFile, output] = argv.slice(2);
const local = name => new URL(name, import.meta.url);
const read = file => JSON.parse(readFileSync(file));
const raw = roomFile ? { rooms: read(roomFile), arena: read(arenaFile) }
  : JSON.parse(gunzipSync(readFileSync(local('rendering-r9.1.samples.json.gz'))));
const report = { rooms: reviewRooms(raw.rooms), arena: reviewArena(raw.arena) };
if (output) {
  writeFileSync(output + '.samples.json.gz', gzipSync(JSON.stringify(raw)), { flag: 'wx' });
  writeFileSync(output + '.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
const saved = read(output ? output + '.json' : local('rendering-r9.1.json'));
if (!roomFile) assert.deepEqual(report, saved);
const rows = [];
function row(name, sample, writes) {
  const { host, frame, interval } = sample.metrics;
  rows.push({ name, host: host.p95Ms, gpu: frame?.p95Ms, interval: interval.p95Ms, late: sample.late,
    draws: writes.draws, bytes: writes.bufferBytes });
}
for (const [mode, room] of Object.entries(report.rooms)) {
  for (const [task, sample] of Object.entries(room.trials)) row(mode + ' ' + task, sample, sample.writes);
}
for (const [mode, result] of Object.entries(report.arena.cases)) {
  assert.equal(result.image, saved.arena.cases[mode].image, 'Changed capture ' + mode);
  row(mode, result.sample, result.writes);
}
console.table(rows);
