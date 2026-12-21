import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { runBrowser } from '../browser.mjs';

await mkdir(argv[2], { recursive: true });
const results = await runBrowser('tests/performance/occlusion-edge.mjs',
  ({ evaluate }) => evaluate('window.occlusionEdge()'), [], 'es');
await writeFile(join(argv[2], 'edges.json'), JSON.stringify(results, null, 2) + '\n');
