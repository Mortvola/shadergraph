import console from 'node:console';
import { once } from 'node:events';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';

const server = editorReads().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const report = await runBrowser('tests/performance/chart-room.mjs',
    async ({ evaluate, product }) => ({ product, ...await evaluate('window.chartRoom()') }),
    [omitFont], 'es', 'http://127.0.0.1:' + server.address().port);
  console.log(JSON.stringify(report, null, 2));
} finally {
  server.close();
}
