import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';

const base = 'e9c3432455ccf49a71d4149244b3910884968bfd';
const original = {
  name: 'r92-scene-nodes',
  enforce: 'pre',
  load(id) {
    const path = id.match(/src\/Renderer\/Drawables\/(Mesh|SceneNodes\/(RenderNode|SceneGraph))\.ts$/)?.[0];
    if (path) return execFileSync('git', ['show', base + ':' + path], { encoding: 'utf8' });
  },
};
async function measure({ evaluate, page }, deep) {
  const result = await evaluate('window.studyTransforms(' + deep + ')');
  const sampledBytes = {};
  for (const key of ['edit1', 'edit512', 'visible', 'pick']) {
    await page('HeapProfiler.startSampling', {
      samplingInterval: 1024, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
    });
    await evaluate('window.sampleTraversal("' + key + '")');
    const { profile } = await page('HeapProfiler.stopSampling');
    sampledBytes[key] = profile.samples.reduce((sum, sample) => sum + sample.size, 0);
  }
  await evaluate('window.releaseStudy()');
  return { ...result, sampledBytes };
}

const report = { base };
for (const variant of ['previous', 'current']) {
  report[variant] = await runBrowser('tests/performance/transform-study.mjs', async browser => ({
    product: browser.product, wide: await measure(browser, false), deep: await measure(browser, true),
  }), variant === 'previous' ? [omitFont, original] : [omitFont], 'es');
}
await writeFile(argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
