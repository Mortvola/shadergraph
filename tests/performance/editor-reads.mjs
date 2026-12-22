import { isDeepStrictEqual } from 'node:util';
import console from 'node:console';
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';

// Give the isolated browser a blank origin. Only forward API reads to the
// local editor, without cookies, redirects or editor startup side effects.
export const editorReads = (onRead, snapshots) => createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') return res.end('<!doctype html><title>Mesh</title>');
  if (req.method !== 'GET' || !req.url.startsWith('/api/')) return res.writeHead(403).end();
  const snapshot = snapshots?.get(req.url);
  if (snapshot) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(snapshot);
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

// Ignore only untouched additions when comparing older room baselines.
function baselineScene(body) {
  const scene = JSON.parse(body.toString());
  if (Array.isArray(scene.lightingPresets) && !scene.lightingPresets.length && scene.lightingPresetsRevision === 0) {
    delete scene.lightingPresets;
    delete scene.lightingPresetsRevision;
  }
  if (scene.activeProbe === null && scene.activeProbeRevision === 0) {
    delete scene.activeProbe;
    delete scene.activeProbeRevision;
  }
  return scene;
}

// R1 captured these API responses before scene environments existed. Remove
// only the exact new defaults from the hash input. Serve original bytes to Chrome.
export function roomBaselineInput(path, body) {
  if (!/^\/api\/(scenes\/\d+|tree-nodes\/\d+\/-?\d+)$/.test(path)) return body;
  const { environment, environmentRevision, ...legacy } = baselineScene(body);
  const defaults = { assetId: null, intensity: 1, rotation: 0, backgroundMode: 'Default', backgroundIntensity: 1 };
  return environmentRevision === 0 && isDeepStrictEqual(environment, defaults)
    ? Buffer.from(JSON.stringify(legacy)) : body;
}

// R2.3 and R2.4 captured assigned scenes before background brightness existed.
// Keep every other field, revision and property order in the digest.
export function lightingBaselineInput(path, body) {
  if (!/^\/api\/(scenes\/\d+|tree-nodes\/\d+\/-?\d+)$/.test(path)) return body;
  const scene = baselineScene(body);
  if (scene.environment?.backgroundMode !== 'Default' || scene.environment.backgroundIntensity !== 1) return body;
  delete scene.environment.backgroundIntensity;
  return Buffer.from(JSON.stringify(scene));
}
