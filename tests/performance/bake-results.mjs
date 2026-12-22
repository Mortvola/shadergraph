import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const coverage = read('./rendering-r6.4.2.json').atlas;
const trials = read('./rendering-r6.5.json');
assert.equal(trials.length, 2);
const rows = [];
for (const [i, report] of trials.entries()) {
  assert.equal(report.triangles, 142384);
  assert.equal(report.fixed, 1083);
  assert.equal(report.textureCount, 91);
  for (const mode of ['preview','full']) {
    const { bakeMs, ...result } = report[mode];
    assert.deepEqual({ ...result, bakeMs }, { ...trials[0][mode], bakeMs });
    const expected = coverage.find(a => a.density === result.density);
    assert.equal(result.covered, expected.covered);
    assert.equal(result.mapped, expected.mapped);
    assert.equal(result.pages.length, 3);
    for (const [j, page] of result.pages.entries()) {
      assert(page.nonzero > 0 && page.max > 0 && Number.isFinite(page.sum));
      assert(Math.abs(page.sum*4**j / result.pages[0].sum - 1) < 1e-6);
    }
    assert(result.valid > 0 && result.valid <= 1728);
    assert(result.probes.flat().every(x => x > 0 && Number.isFinite(x)));
    assert.notDeepEqual(result.probes[0],result.probes[2]);
    const bytes = report.treeBytes + result.cpuResultBytes + result.paddingScratchBytes;
    assert(bytes < 128*1024*1024);
    const seconds = (bakeMs + report.prepareMs + report.captureMs)/1000;
    rows.push({ trial: i+1, mode, seconds: +seconds.toFixed(3), valid: result.valid, covered: result.covered,
      trackedMiB: +(bytes / 1048576).toFixed(2), investigate: seconds > (mode === 'preview' ? 5 : 60) });
  }
}
console.table(rows);
