/* global process, URL, fetch, AbortSignal, console, setTimeout, clearTimeout */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const serverRepo = resolve(workspace, process.env.GAME_SERVER_DIR ?? '../game-server');
const environmentTests = process.argv.includes('--environments');
const fixture = environmentTests
  ? 'tests/scene-history/environments.test.mjs' : 'tests/scene-history/scene-history.test.cjs';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} exited with ${result.status ?? result.signal}`);
  }
}

async function availablePort() {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((done, reject) => listener.close((error) => error ? reject(error) : done()));
  return port;
}

const dataPort = await availablePort();
const temp = mkdtempSync(join(tmpdir(), 'shadergraph-scene-history-'));
const data = join(temp, 'postgres');
const databaseLog = join(temp, 'postgres.log');
const serverLog = join(temp, 'server.log');
let databaseStarted = false;
let server;
try {
  run('initdb', ['-D', data, '-U', 'history_test', '-A', 'trust', '--no-locale']);
  run('pg_ctl', ['-D', data, '-l', databaseLog, '-o', `-p ${dataPort} -h 127.0.0.1 -k "${temp}"`, '-w', 'start']);
  databaseStarted = true;
  const port = await availablePort();
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: String(port),
    APP_KEY: randomBytes(32).toString('hex'),
    LOG_LEVEL: 'warn',
    SESSION_DRIVER: 'memory',
    DRIVE_DISK: 'public',
    TEST_UPLOADS_DIR: join(temp, 'uploads'),
    DB_HOST: '127.0.0.1',
    DB_PORT: String(dataPort),
    DB_USER: 'history_test',
    DB_PASSWORD: '',
    DB_DATABASE: 'postgres',
  };
  run(process.execPath, ['ace', 'migration:run', '--force'], { cwd: serverRepo, env });

  const inventory = process.argv.includes('--inventory');
  const inspector = inventory || process.argv.includes('--inspector');
  const connection = ['-X', '-v', 'ON_ERROR_STOP=1', '-h', env.DB_HOST, '-p', env.DB_PORT,
    '-U', env.DB_USER, '-d', env.DB_DATABASE];
  if (inventory) {
    // The API runs as a non-owner so revoking a privilege really takes effect.
    run('psql', [...connection, '-c', `
      CREATE ROLE inventory_editor LOGIN;
      GRANT ALL ON ALL TABLES IN SCHEMA public TO inventory_editor;
      GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO inventory_editor;
    `]);
  }
  if (process.argv.includes('--reference-plans')) {
    run('psql', [...connection, '-f', join(workspace, 'tests/scene-history/reference-plans.sql')]);
  }
  if (!inspector && !environmentTests) {
    run('psql', [...connection, '-c', `
        CREATE TABLE fixture_rejections (scene_id integer PRIMARY KEY);
        CREATE TABLE fixture_invalidations (scene_id integer);
      `]);
  }
  const log = openSync(serverLog, 'w');
  try {
    const entry = inspector || environmentTests ? 'bin/server.ts' : 'tests/reference-fixture.mjs';
    server = spawn(process.execPath, ['--import=ts-node-maintained/register/esm', entry], {
      cwd: serverRepo, env: inventory ? { ...env, DB_USER: 'inventory_editor' } : env, stdio: ['ignore', log, log],
    });
  } finally {
    closeSync(log);
  }

  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  while (true) {
    if (server.exitCode !== null || Date.now() >= deadline) {
      throw new Error('The temporary game server did not start.');
    }
    try {
      await fetch(origin, { signal: AbortSignal.timeout(500) });
      break;
    } catch {
      await delay(100);
    }
  }
  const tests = inventory ? ['tests/inspector/inventory.mjs']
    : inspector ? ['tests/inspector/saved.mjs'] : ['--test', fixture];
  run(process.execPath, tests, {
    cwd: workspace,
    env: {
      ...env, NODE_ENV: inspector || environmentTests ? 'production' : 'test',
      HISTORY_TEST_ORIGIN: origin, GAME_SERVER_DIR: serverRepo,
    },
  });
} catch (error) {
  for (const path of [serverLog, databaseLog]) {
    try {
      console.error(readFileSync(path, 'utf8'));
    } catch (logError) {
      if (logError.code !== 'ENOENT') {
        console.error(logError);
      }
    }
  }
  throw error;
} finally {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill('SIGTERM');
    const killTimer = setTimeout(() => server.kill('SIGKILL'), 3000);
    try {
      await exited;
    } finally {
      clearTimeout(killTimer);
    }
  }
  if (databaseStarted) {
    run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
  }
  rmSync(temp, { recursive: true, force: true });
}
