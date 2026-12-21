import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { runBrowser } from '../browser.mjs';

await mkdir(argv[2], { recursive: true });
const results = await runBrowser('tests/performance/emitter-scan.mjs',
  ({ evaluate }) => evaluate('window.scanEmitters()'), [], 'es');
await writeFile(join(argv[2], 'scan.json'), JSON.stringify(results, null, 2) + '\n');
