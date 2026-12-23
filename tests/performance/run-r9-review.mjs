import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { argv, cwd } from 'node:process';
import console from 'node:console';
import { omitFont, runBrowser } from '../browser.mjs';
import { editorReads } from './editor-reads.mjs';
import { resident, sampleReview } from './sample-review.mjs';
import { revisions, rooms, matrix, order } from './review-plan.mjs';

const git = (...args) => execFileSync('git',args,{ encoding:'utf8' }).trimEnd();
const hash = data => createHash('sha256').update(data).digest('hex');
const dir = argv[2];
if (!dir) throw new Error('Supply an output directory');
mkdirSync(dir,{ recursive:true });
git('diff','--exit-code','--quiet',revisions.candidate,'--','src');
if (git('ls-files','--others','--exclude-standard','src')) throw new Error('Untracked renderer sources');

// Both builds use exactly the same harness. Substitute the original source
// before Vite and Babel transform it. No checkout or index changes.
function source(revision) {
  const changed = git('diff','--name-only',revisions.candidate,revision,'--','src');
  const paths = new Set(changed.split('\n').filter(Boolean));
  return { name:'r9-source',enforce:'pre',load(id) {
    const path = relative(cwd(),id);
    if (paths.has(path)) return git('show',revision+':'+path);
  } };
}

async function lifetime(session) {
  const { evaluate, page, pid, product } = session;
  const initial = await evaluate('window.startLifetime()');
  async function collect() {
    await page('HeapProfiler.collectGarbage');
    const { usedSize } = await page('Runtime.getHeapUsage');
    return { ...await evaluate('window.retainedArena()'),heapBytes:usedSize,rssKiB:await resident(pid) };
  }
  const batches = [];
  for (let i = 0; i < 5; i++) {
    const run = await sampleReview(session,'window.reviewLifetime()');
    batches.push({ ...run,...await collect() });
  }
  await evaluate('window.endLifetime()');
  const retired = await collect();
  return { product,...initial,batches,retired };
}

async function run(name,version) {
  const path = join(dir,version+'-'+name+'.json');
  if (existsSync(path)) return;
  const revision = revisions[version];
  const room = rooms.includes(name);
  const long = name === 'lifetime';
  const file = long ? 'review-lifetime' : room ? 'fixture-rooms' : 'fixture-arena-entry';
  const expression = room ? 'window.fixtureRoom("'+name+'")' : 'window.fixtureArena("'+name+'",false)';
  const reads = new Map();
  const server = editorReads((url,bytes) => reads.set(url,hash(bytes))).listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    console.log(new Date().toISOString(),version,name);
    const result = await runBrowser('tests/performance/'+file+'.mjs',async session => long
      ? lifetime(session) : { product:session.product,...await session.evaluate(expression) },
    [omitFont,source(revision)],'es','http://127.0.0.1:'+server.address().port,{ timeoutMs:600000 });
    result.inputs = hash(JSON.stringify([...reads].sort()));
    writeFileSync(path,JSON.stringify({ revision,name,result }),{ flag:'wx' });
  } finally {
    server.close();
  }
}
const cases = argv.includes('--lifetime') ? ['lifetime'] : matrix;
for (const [i,name] of cases.entries()) for (const version of order(i)) await run(name,version);
