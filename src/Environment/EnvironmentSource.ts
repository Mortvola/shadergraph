import Http from '../Http/src';
import { decodeRadiance, radianceLimits } from './Radiance';
import EnvironmentManager, { type EnvironmentRequest } from './EnvironmentManager';
import type { EnvironmentBuild } from './EnvironmentMemory';
import { gpu } from '../Renderer/Gpu';

async function loadEnvironmentSource(request: EnvironmentRequest, signal: AbortSignal) {
  signal.throwIfAborted();
  const response = await Http.get(`/api/environments/${request.id}/file`, signal);
  if (!response.ok) throw new Error(await response.errorMessage('Could not load the HDR panorama.'));
  const source = await response.blob();
  signal.throwIfAborted();
  if (source.size > radianceLimits.fileBytes) throw new Error('HDR file exceeds 16 MiB.');
  const bytes = new Uint8Array(await source.arrayBuffer());
  signal.throwIfAborted();
  return decodeRadiance(bytes);
}

// The GPU preparation stage owns its allocations through build.allocate.
// Decoded pixels are local to this job and never cached on the project item.
export function createEnvironmentManager<T>(
  prepare: (
    request: EnvironmentRequest, build: EnvironmentBuild, source: ReturnType<typeof decodeRadiance>,
  ) => Promise<T>,
  residentBytes?: (resolution: number) => number,
) {
  return new EnvironmentManager(gpu, async (request, build) => {
    const source = await loadEnvironmentSource(request, build.signal);
    build.signal.throwIfAborted();
    return prepare(request, build, source);
  }, residentBytes);
}
