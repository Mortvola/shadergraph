import console from 'node:console';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { arch, cpus, platform, totalmem } from 'node:os';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { omitFont, runBrowser } from '../browser.mjs';

const args = process.argv.slice(2);
const room = args.map(Number);
if (args.length && (args.length !== 2 || room.some(id => !Number.isSafeInteger(id) || id <= 0))) {
  throw new Error('Usage: npm run bench:mesh [-- PROJECT_ID SCENE_ID]');
}

// Give the isolated browser a blank origin. Only forward API reads to the
// local editor, without cookies, redirects or editor startup side effects.
const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') return res.end('<!doctype html><title>Mesh</title>');
  if (req.method !== 'GET' || !req.url.startsWith('/api/')) return res.writeHead(403).end();
  try {
    const response = await globalThis.fetch('http://localhost:3000' + req.url, { redirect: 'error' });
    const body = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, { 'Content-Type': response.headers.get('content-type') || 'application/json' });
    res.end(body);
  } catch (error) {
    console.error(error.message);
    res.writeHead(502).end();
  }
});
try {
  let origin;
  if (room.length) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  const result = await runBrowser('tests/performance/mesh.mjs', async ({ evaluate, product, jsVersion }) => ({
    platform: platform(), arch: arch(), cpu: cpus()[0]?.model, memory: totalmem(), product, jsVersion,
    ...await evaluate('window.measureMesh(...' + JSON.stringify(room) + ')'),
  }), [omitFont], 'es', origin);
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (server.listening) server.close();
}
