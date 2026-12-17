import console from 'node:console';
import { arch, cpus, platform } from 'node:os';
import { omitFont, runBrowser } from '../browser.mjs';

const runs = [];
for (let i = 0; i < 3; i++) {
  await runBrowser('tests/performance/viewport.mjs', async ({ evaluate, product }) => {
    if (!i) console.log(product, platform(), arch(), cpus()[0].model, '640x360, scale 1, 256 billboards');
    const { rows, counts } = await evaluate('window.measureViewport()');
    console.log('Profile', i + 1, 'passes per frame', counts.passes, 'uniform writes', counts.writes);
    runs.push(rows);
  }, [omitFont], 'es');
}
console.log('Median milliseconds per frame across three fresh browser profiles');
console.table(runs[0].map(({ mode, motion }, index) => {
  const row = { mode, motion };
  for (const key of ['cpuMs', 'drainedMs', 'gpuMs']) {
    const values = runs.map(run => run[index][key]);
    row[key] = values.includes(null) ? 'unavailable' : +values.sort((a, b) => a - b)[1].toFixed(3);
  }
  return row;
}));
