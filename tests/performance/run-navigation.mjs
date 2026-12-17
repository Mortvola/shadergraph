import process from 'node:process';
import console from 'node:console';
import { runBrowser } from '../browser.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--snapshot')) {
  throw new Error('Usage: npm run bench:navigation -- [--snapshot FILE]');
}
const checkpoints = [1, 10, 30, 100, 200];

async function measure({ page, evaluate, saveHeapSnapshot, product, jsVersion }, size, cached) {
  const call = expression => evaluate('navigationMemory.' + expression);
  const setup = (track = false) => call(`setup(${size}, ${cached}, ${track})`);
  async function heap() {
    // Let cleanup run on a new task and clear any WeakRef keep-alives before GC.
    await evaluate('new Promise(resolve => setTimeout(resolve, 0))');
    await page('HeapProfiler.collectGarbage');
    return (await page('Runtime.getHeapUsage')).usedSize;
  }

  await setup();
  await call('run(3)');
  await call('dispose()');
  const before = await heap();
  const delta = async () => +(((await heap()) - before) / 1048576).toFixed(3);
  await setup();
  const row = { workload: cached ? 'cachedSwitch' : 'prefabBack', size, loaded: await delta() };
  async function runCheckpoints(record) {
    let previous = 0;
    for (const cycles of checkpoints) {
      await call(`run(${cycles - previous})`);
      await record(cycles);
      previous = cycles;
    }
  }
  await runCheckpoints(async cycles => { row['after ' + cycles] = await delta(); });
  await call('dispose()');
  row.disposed = await delta();
  if (args[1] && !cached && size === 512) await saveHeapSnapshot(args[1]);

  async function verify(cycles) {
    await heap();
    await call(`verifyLifetime(${cached}, ${cycles})`);
  }
  await setup(true);
  await runCheckpoints(verify);
  await call('dispose()');
  await verify(checkpoints.at(-1));
  return { product, jsVersion, row };
}

const rows = [];
for (const cached of [false, true]) {
  for (const size of [32, 128, 512]) {
    // A new browser per case prevents earlier runs from pre-sizing shared tables.
    const result = await runBrowser('tests/performance/navigation.mjs', browser => measure(browser, size, cached));
    if (!rows.length) console.log(result.product, result.jsVersion, 'JS heap delta in MiB');
    rows.push(result.row);
  }
}
console.table(rows);
