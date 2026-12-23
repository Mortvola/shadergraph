import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL, URL } from 'node:url';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';

const chrome = process.env.CHROME_BIN || (platform() === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');

export async function runBrowser(entry, run, plugins = [], format = 'iife', origin, options = {}) {
  const { visible = false, timeoutMs = 180000 } = options;
  const [bundle] = await build({
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [...plugins, {
      name: 'omit-editor-startup',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('/State/store')) return '\0store'; },
      load(id) { if (id === '\0store') return 'export const store = {}; export const useStores = () => store;'; },
    }],
    build: {
      write: false, sourcemap: false, target: 'esnext', minify: 'esbuild',
      // The in-memory runner evaluates a single bundle, including lazy geometry helpers.
      rollupOptions: { output: { inlineDynamicImports: true } },
      lib: { entry, formats: [format], name: 'Properties' },
    },
  });

  // Chrome DevTools Protocol over anonymous pipes. No listening port or personal browser profile.
  const profile = await mkdtemp(join(tmpdir(), 'property-bench-'));
  const html = join(profile, 'benchmark.html');
  await writeFile(html, '<!doctype html><title>Property benchmarks</title>');
  const browser = spawn(chrome, [...(visible ? [] : ['--headless']), '--no-first-run',
    '--disable-background-networking',
    '--no-default-browser-check', '--remote-debugging-pipe', '--user-data-dir=' + profile],
  { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
  const closed = once(browser, 'close');
  const pending = new Map();
  let id = 0;
  let buffer = '';
  let gc = [];
  let finishTrace;
  let snapshotChunks;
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
      } else if (event.method === 'HeapProfiler.addHeapSnapshotChunk') {
        snapshotChunks?.push(event.params.chunk);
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
  async function start() {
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
    const { product, jsVersion } = await send('Browser.getVersion');
    // A local document provides the secure context required by WebGPU constants.
    const url = origin ? new URL('/', origin) : pathToFileURL(html);
    const navigation = await page('Page.navigate', { url: url.href });
    if (navigation.errorText) throw new Error(navigation.errorText);
    const ready = 'location.href === ' + JSON.stringify(url.href) + ' && document.readyState === "complete"';
    while (!await evaluate(ready)) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    async function saveHeapSnapshot(path) {
      snapshotChunks = [];
      try {
        await page('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
        await writeFile(path, snapshotChunks.join(''), { flag: 'wx' });
      } finally {
        snapshotChunks = undefined;
      }
    }
    async function traceGC(task) {
      gc = [];
      const traced = new Promise(resolve => { finishTrace = resolve; });
      await page('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' });
      await task();
      await page('Tracing.end');
      await traced;
      return gc;
    }

    const source = bundle.output.find(item => item.isEntry).code;
    for (const asset of bundle.output) {
      if (asset.type === 'asset' && asset.fileName.endsWith('.css')) {
        await evaluate('document.head.appendChild(document.createElement("style")).textContent = '
          + JSON.stringify(asset.source) + '; void 0');
      }
    }
    // The renderer initializes WebGPU with top-level await. Keep the CPU
    // benchmark in its original script context.
    await evaluate(format === 'es' ? '(async () => {' + source + '\n})()' : source);
    return run({ pid: browser.pid, page, evaluate, traceGC, saveHeapSnapshot, product, jsVersion });
  }
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    browser.kill('SIGKILL');
  }, timeoutMs);
  try {
    return await Promise.race([start(), closed.then(() => {
      throw new Error(timedOut ? 'Chrome exceeded ' + timeoutMs + ' ms' : 'Chrome exited prematurely');
    })]);
  } finally {
    clearTimeout(timeout);
    if (browser.exitCode === null && browser.signalCode === null && browser.pid) {
      void send('Browser.close');
      setTimeout(() => browser.kill('SIGKILL'), 5000).unref();
    }
    await closed.catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

export const omitFont = {
  // The 3D scene needs no editor font atlas or server.
  name: 'omit-editor-font',
  enforce: 'pre',
  resolveId(id) { if (id.endsWith('/Font')) return '\0font'; },
  load(id) { if (id === '\0font') return 'export const font = {}; export default class Font {}'; },
};
