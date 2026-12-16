/* global fetch */
import console from 'node:console';
import process from 'node:process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { omitFont, runBrowser } from '../browser.mjs';
import createScene from '../scene-history/create-scene.cjs';

const { HISTORY_TEST_ORIGIN: origin, GAME_SERVER_DIR, DB_HOST, DB_PORT, DB_USER, DB_DATABASE } = process.env;
if (!origin) throw new Error('Run npm run test:inspector-saved with the temporary database.');
const { Client } = createRequire(join(GAME_SERVER_DIR, 'package.json'))('pg');
const db = new Client({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, database: DB_DATABASE });

async function post(path, body) {
  const response = await fetch(origin + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

await db.connect();
try {
  const project = await post('projects');
  const world = await createScene(db, 'Stage');
  const rig = await createScene(db, 'Rig');
  const box = await createScene(db, 'Box');
  const { clip } = await post('animation-clips', {
    name: 'Slide', parentId: project.rootFolder, projectId: project.id,
    descriptor: { schemaVersion: 1, frameRate: 30, duration: 2, loop: false, tracks: [] },
  });
  for (const asset of [world, rig, box]) {
    await db.query('insert into folder_items(name,type,item_id,parent_id) values ($1,$2,$3,$4)',
      [asset.name, asset === world ? 'scene' : 'tree-node', asset.id, project.rootFolder]);
    const components = { Transform: {} };
    if (asset === world) {
      components.Light = { lightType: 'directional' };
      components.AnimationPlayer = { clips: [{ alias: 'Slide', clipId: clip.id }], autoplay: 'Slide', speed: 1 };
    }
    if (asset === box) {
      components.Transform.translate = [3, 1, 0];
      components.Cube = {};
    }
    for (const [type, props] of Object.entries(components)) {
      await db.query('insert into components(scene_object_id,type,props) values ($1,$2,$3)',
        [asset.objectId, type, JSON.stringify(props)]);
    }
  }
  const place = (parent, prefab) => post('tree-nodes/' + parent.id, {
    parentNodeId: parent.rootNodeId, modifierNodeId: null, pathId: null, subSceneId: prefab.id,
  });
  await place(rig, box);
  await place(world, rig);
  await place(world, rig);
  const args = JSON.stringify({ world, projectId: project.id, clipId: clip.id });
  const result = await runBrowser('tests/inspector/saved.jsx',
    ({ evaluate }) => evaluate('window.verifySavedInspector(' + args + ')'), [omitFont], 'es', origin);
  console.log('Saved Inspector checks passed', result);
} finally {
  await db.end();
}
