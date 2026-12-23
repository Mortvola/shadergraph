import { argv } from 'node:process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
export async function runExperiments(entry,experiments,plugins = () => [], browserOptions) {
  const report = {};
  for (const [mode,expression] of Object.entries(experiments)) {
    const reads = new Map();
    const server = editorReads((url,bytes) => reads.set(url,hash(bytes))).listen(0,'127.0.0.1');
    await once(server,'listening');
    try {
      report[mode] = await runBrowser(entry,async ({ evaluate, product }) => ({
        product, ...await evaluate(expression),
      }),[omitFont,...plugins(mode)],'es','http://127.0.0.1:'+server.address().port,browserOptions);
      if (mode !== 'chart') report[mode].inputs = hash(JSON.stringify([...reads].sort()));
    } finally {
      server.close();
    }
  }
  await writeFile(argv[2],JSON.stringify(report,null,2)+'\n',{ flag: 'wx' });
}
