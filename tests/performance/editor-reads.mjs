import { isDeepStrictEqual } from 'node:util';
import console from 'node:console';
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';

// Give the isolated browser a blank origin. Only forward API reads to the
// local editor, without cookies, redirects or editor startup side effects.
export const editorReads = (onRead) => createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') return res.end('<!doctype html><title>Mesh</title>');
  if (req.method !== 'GET' || !req.url.startsWith('/api/')) return res.writeHead(403).end();
  try {
    const response = await globalThis.fetch('http://localhost:3000' + req.url, { redirect: 'error' });
    const body = Buffer.from(await response.arrayBuffer());
    onRead?.(req.url, body);
    res.writeHead(response.status, { 'Content-Type': response.headers.get('content-type') || 'application/json' });
    res.end(body);
  } catch (error) {
    console.error(error.message);
    res.writeHead(502).end();
  }
});

// R1 captured these API responses before scene environments existed. Remove
// only the exact new defaults from the hash input. Serve original bytes to Chrome.
export function roomBaselineInput(path, body) {
  if (!/^\/api\/(scenes\/\d+|tree-nodes\/\d+\/-?\d+)$/.test(path)) return body;
  const { environment, environmentRevision, ...legacy } = JSON.parse(body.toString());
  const defaults = { assetId: null, intensity: 1, rotation: 0, backgroundMode: 'Default' };
  return environmentRevision === 0 && isDeepStrictEqual(environment, defaults)
    ? Buffer.from(JSON.stringify(legacy)) : body;
}
