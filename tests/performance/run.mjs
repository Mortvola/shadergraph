import console from 'node:console';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';

const chrome = process.env.CHROME_BIN || (platform() === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const [bundle] = await build({
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  plugins: [{
    name: 'omit-editor-startup',
    enforce: 'pre',
    resolveId(id) { if (id.endsWith('/State/store')) return '\0store'; },
    load(id) { if (id === '\0store') return 'export const store = {}'; },
  }],
  build: {
    write: false, sourcemap: false, target: 'esnext', minify: 'esbuild',
    lib: { entry: 'tests/performance/properties.mjs', formats: ['iife'], name: 'Properties' },
  },
});

// Chrome DevTools Protocol over anonymous pipes. No listening port or personal browser profile.
const profile = await mkdtemp(join(tmpdir(), 'property-bench-'));
const html = join(profile, 'benchmark.html');
await writeFile(html, '<!doctype html><title>Property benchmarks</title>');
const browser = spawn(chrome, ['--headless', '--no-first-run', '--disable-background-networking',
  '--no-default-browser-check', '--remote-debugging-pipe', '--user-data-dir=' + profile],
{ stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
const closed = once(browser, 'close');
const pending = new Map();
let id = 0;
let buffer = '';
let gc = [];
let finishTrace;
browser.stdio[4].setEncoding('utf8').on('data', chunk => {
  buffer += chunk;
  const messages = buffer.split('\0');
  buffer = messages.pop();
  for (const message of messages) {
    const event = JSON.parse(message);
    if (event.method === 'Tracing.dataCollected') {
      gc.push(...event.params.value.filter(e => e.ph === 'X' && ['MinorGC', 'MajorGC'].includes(e.name)));
    } else if (event.method === 'Tracing.tracingComplete') {
      finishTrace();
    } else if (pending.has(event.id)) {
      const { resolve, reject } = pending.get(event.id);
      pending.delete(event.id);
      if (event.error) reject(new Error(event.error.message));
      else resolve(event.result);
    }
  }
});
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}
function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const quantile = q => sorted[Math.ceil(q * sorted.length) - 1];
  return { medianMs: quantile(0.5), p95Ms: quantile(0.95) };
}
async function measure() {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  async function evaluate(expression) {
    const result = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  }
  async function heap() {
    await page('HeapProfiler.collectGarbage');
    return (await page('Runtime.getHeapUsage')).usedSize;
  }

  const { product, jsVersion } = await send('Browser.getVersion');
  // A local document provides the secure context required by WebGPU constants.
  const navigation = await page('Page.navigate', { url: pathToFileURL(html).href });
  if (navigation.errorText) throw new Error(navigation.errorText);
  while (!await evaluate('location.protocol === \'file:\' && document.readyState === \'complete\'')) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const names = await evaluate(bundle.output.find(item => item.isEntry).code + '\n;bench.names');
  const results = {};
  for (const name of names) {
    const before = await heap();
    const setupMs = await evaluate('bench.setup(' + JSON.stringify(name) + ')');
    await evaluate('bench.run(12)');
    const retainedBytes = await heap() - before;
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await evaluate('bench.run(30)'));

    // Run tracing and sampling separately. Stopping the profiler can itself trigger GC.
    await heap();
    gc = [];
    const traced = new Promise(resolve => { finishTrace = resolve; });
    await page('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' });
    await evaluate('bench.run(20)');
    await page('Tracing.end');
    await traced;
    await heap();
    await page('HeapProfiler.startSampling', { samplingInterval: 16384,
      includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await evaluate('bench.run(20)');
    const { profile: samplesProfile } = await page('HeapProfiler.stopSampling');
    const allocatedBytesPerStep = samplesProfile.samples.reduce((sum, sample) => sum + sample.size, 0) / 20;
    const timings = stats(runs.flatMap(run => run.times));
    const medians = runs.map(run => stats(run.times).medianMs);
    results[name] = { ...timings, medians, setupMs, retainedBytes, allocatedBytesPerStep,
      collections: gc.length, gcMs: gc.reduce((sum, event) => sum + event.dur, 0) / 1000, runs };

    await evaluate('bench.clear()');
  }
  const cpu = cpus()[0].model;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ product, jsVersion, platform: platform(), release: release(), arch: arch(),
      cpu, results }, null, 2));
  } else {
    console.log(product, cpu, platform(), arch());
    console.table(Object.entries(results).map(([workload, row]) => ({
      workload, 'median ms': row.medianMs.toFixed(2), 'p95 ms': row.p95Ms.toFixed(2),
      'run medians ms': row.medians.map(value => value.toFixed(1)).join(' / '),
      'setup ms': row.setupMs.toFixed(2), 'heap MiB': (row.retainedBytes / 1048576).toFixed(2),
      'sampled KiB/step': (row.allocatedBytesPerStep / 1024).toFixed(1),
      'GCs/20 steps': row.collections, 'GC ms/20 steps': row.gcMs.toFixed(2),
    })));
  }
}

const timeout = setTimeout(() => browser.kill('SIGKILL'), 180000);
try {
  await Promise.race([measure(), closed.then(() => { throw new Error('Chrome exited prematurely'); })]);
} finally {
  clearTimeout(timeout);
  if (browser.exitCode === null && browser.signalCode === null && browser.pid) {
    void send('Browser.close');
    setTimeout(() => browser.kill('SIGKILL'), 5000).unref();
  }
  await closed.catch(() => {});
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
