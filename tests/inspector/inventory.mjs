/* global fetch */
import { verifyCleanup } from './cleanup.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { omitFont, runBrowser } from '../browser.mjs';
import createScene from '../scene-history/create-scene.cjs';

const { HISTORY_TEST_ORIGIN: origin, GAME_SERVER_DIR, DB_HOST, DB_PORT, DB_USER, DB_DATABASE } = process.env;
if (!origin || DB_USER !== 'history_test') throw new Error('Use npm run test:inventory with a disposable database.');
const { Client } = createRequire(join(GAME_SERVER_DIR, 'package.json'))('pg');
const db = new Client({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, database: DB_DATABASE });
const request = async (path, method = 'GET') => {
  const response = await fetch(origin + '/api/' + path, { method, headers: { Accept: 'application/json' } });
  assert.ok(response.ok, (await response.clone().text()).slice(0, 500));
  return response.json();
};
await db.connect();
try {
  const project = await request('projects', 'POST');
  const other = await request('projects', 'POST');
  const query = (sql, ...args) => db.query(sql, args);
  const entry = (name, type, id, parent = project.rootFolder) => query(
    'insert into folder_items(name,type,item_id,parent_id) values ($1,$2,$3,$4)', name,type,id,parent);
  const report = () => request('projects/' + project.id + '/dependencies');
  const world = await createScene(db, 'Closed room');
  const prefab = await createScene(db, 'Piano');
  await entry(world.name,'scene',world.id);
  await entry(prefab.name,'tree-node',prefab.id);
  await query('insert into tree_nodes(id,scene_id,parent_node_id,root_scene_id) values (42,$1,$2,$3)',
    world.id, world.rootNodeId, prefab.id);
  await query('insert into textures(id,name,filename) values ' +
    '(7,\'Walnut\',\'a\'),(8,\'Map\',\'b\'),(9,\'Clip only\',\'c\')');
  await entry('English walnut','texture',7);
  await entry('Timber','texture',7);
  await entry('Private alias','texture',7,other.rootFolder);
  await entry('Map','texture',8);
  await entry('Clip only','texture',9);
  await query('insert into shader_descriptors(id,name,descriptor) values (7,$1,$2)', 'Lit', {
    properties: [{ name: 'Surface', dataType: 'texture2D', value: '7' }],
  });
  await entry('Lit • Interior surfaces','shader',7);
  await query(`insert into materials(id,name,shader_id,properties)
    select i,'Finish ' || i,7,$1::json from generate_series(1,100) i`,
  JSON.stringify([{ name: 'Surface', value: { dataType: 'texture2D', value: 8 } }]));
  await query(`insert into folder_items(name,type,item_id,parent_id)
    select name,'material',id,$1 from materials`, project.rootFolder);
  await query('insert into models(id,name,filename) values (7,\'Chair\',\'chair\')');
  await entry('Chair','model',7);
  await query('insert into components(scene_object_id,type,props) values ($1,\'Mesh\',$2)', prefab.objectId,
    { enabled: false, meshId: '7', materials: { top: '1' } });
  await query('insert into node_modifications(scene_id,node_id,path_id,scene_object) values ($1,$2,0,$3)',
    world.id, world.rootNodeId, { Mesh: { edgeMaterialId: '2', materials: [3] } });
  await query('insert into animation_clips(id,project_id,descriptor) values (1,$1,$2),(2,$1,$3)',
    project.id, { clipId: '2', textureId: 9 }, { autoplay: 1 });
  await entry('A','animation-clip',1);
  await entry('B','animation-clip',2);
  await query(`insert into environments(id,name,filename,project_id,width,height,importer_version)
    values (7,'Sky','sky.hdr',$1,8,4,1)`, project.id);
  await entry('Sky','environment',7);
  await query('update scenes set environment_id=7 where id=$1', world.id);
  const privateScene = await createScene(db, 'Secret room');
  await entry('Private folder','scene',privateScene.id,other.rootFolder);
  await query('insert into components(scene_object_id,type,props) values ($1,\'Cube\',$2)',
    privateScene.objectId, { materialId: 99 });
  const result = await report();
  const asset = key => result.assets.find(item => item.key === key);
  assert.equal(result.complete, true, JSON.stringify(result.issues));
  assert.equal(asset('texture:7').paths.length, 2);
  assert.ok(asset('texture:7').shared);
  assert.ok(asset('material:3').reachable);
  assert.equal(result.links.filter(e => e.target === 'shader:7').length, 100);
  const walnut = result.links.filter(e => e.target === 'texture:7');
  assert.equal(walnut.length, 1);
  assert.equal(walnut[0].owner, 'shader:7');
  assert.match(walnut[0].field, /Surface/);
  for (const type of ['shader','texture','model','environment']) assert.ok(asset(type + ':7').reachable, type);
  assert.ok(result.links.some(e => e.field.includes('Override') && e.target === 'material:2'));
  assert.equal(asset('material:99').external, true);
  assert.equal(asset('material:99').reachable, false);
  assert.doesNotMatch(JSON.stringify(result), /Secret room|Private folder|Private alias/);
  assert.equal(result.links.filter(e => e.target.startsWith('animation-clip:')).length, 2);
  await runBrowser('tests/inspector/inventory.jsx', ({ evaluate }) =>
    evaluate('window.checkInventory(' + project.id + ')'), [], 'es', origin);
  const protectedPaths = [
    'textures/7', 'textures/9', 'materials/1', 'materials/2', 'materials/3', 'shader-descriptors/7',
  ];
  for (const path of protectedPaths) {
    assert.equal((await fetch(origin + '/api/' + path, { method: 'DELETE' })).status, 409, path);
  }
  await verifyCleanup({ origin, project, other, entry, query, request, report });
  await runBrowser('tests/inspector/cleanup.jsx', ({ evaluate }) =>
    evaluate('window.checkCleanup(' + project.id + ')'), [omitFont], 'es', origin);
  const reloaded = await report();
  assert.ok(!reloaded.assets.some(asset => asset.key === 'texture:24'));
  assert.ok(reloaded.assets.some(asset => asset.key === 'texture:7'));
  await query('update animation_clips set descriptor=\'false\' where id=1');
  await query('update materials set shader_id=54321 where id=1');
  const broken = await report();
  assert.equal(broken.complete, false);
  assert.deepEqual((await request('projects/' + project.id + '/unused-assets')).items, []);
  assert.deepEqual(broken.broken, ['shader:54321']);
  assert.ok(broken.issues.some(i => i.owner === 'animation-clip:1'));
} finally {
  await db.end();
}
