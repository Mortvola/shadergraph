/* global fetch */
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

export async function verifyCleanup({ origin, project, other, entry, query, request, report }) {
  const path = 'projects/' + project.id + '/unused-assets';
  const list = () => request(path);
  const commit = async (items, status, confirm = true, url = path) => {
    const response = await fetch(origin + '/api/' + url + '/delete', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ items, confirm }),
    });
    if (status === undefined) return response.status;
    assert.equal(response.status, status, (await response.text()).slice(0, 400));
  };
  const uploads = join(process.env.TEST_UPLOADS_DIR, 'textures');
  await mkdir(uploads, { recursive: true });
  for (const [id, filename] of [[20,'single'],[21,'same'],[22,'same'],[23,'retry'],[24,'ui']]) {
    await query('insert into textures(id,name,filename) values ($1,$2,$2)', id,filename);
    await entry('Test ' + id,'texture',id);
    if (id !== 23) await writeFile(join(uploads, filename), 'abc');
  }
  await query('insert into shader_descriptors(id,name,descriptor) values (55,\'Unplaced\',\'{}\')');
  await entry('Unplaced','shader',55);
  await query('update materials set shader_id=55 where id=98');
  await query('insert into shader_descriptors(id,name,descriptor) values (56,\'Track only\',\'{}\')');
  await entry('Track only','shader',56);
  await query('update animation_clips set descriptor=$1 where id=2', {
    autoplay: 1, tracks: [{ target: { property: 'material:Mesh:56:float:roughness' } }],
  });
  const first = await list();
  const find = (key, scan = first) => scan.items.find(item => item.key === key);
  assert.ok(first.complete);
  for (const key of ['scene:1','texture:7','texture:8','texture:9','animation-clip:1','animation-clip:2',
    'material:1','material:2','material:3','material:99','model:7',
    'environment:7','shader:7','shader:55','shader:56']) {
    assert.ok(!find(key), key);
  }
  const single = find('texture:20');
  assert.equal(single.fileBytes, 3);
  assert.ok(find('texture:21').sharedFile);
  await query('revoke delete on textures from inventory_editor');
  await commit([single],403);
  await query('grant delete on textures to inventory_editor');
  const duplicate = [find('material:97')];
  const results = await Promise.all([commit(duplicate),commit(duplicate)]);
  assert.deepEqual(results.sort(),[200,409]);
  await commit([single],422,false);
  await commit([single,single],422);
  await commit([single],409,true,'projects/' + other.id + '/unused-assets');
  await commit([single, { ...single, key:'texture:7' }],409);
  await commit([{ ...single, revision: 'stale' }],409);
  // Hold a real save lock while a competing confirmation starts.
  await query('begin');
  await query('select pg_advisory_xact_lock_shared(137521189, 1)');
  await query('update materials set properties=$1 where id=87',JSON.stringify([{ textureId: '20' }]));
  const race = commit([find('material:98'),single],409);
  await delay(60);
  await query('commit');
  await race;
  assert.ok(find('material:98',await list()));
  await query('update materials set properties=\'[]\' where id=87');
  async function folderRace(sql, ...params) {
    await query('begin');
    await query(sql,...params);
    const pending = commit([single],409);
    await delay(60);
    await query('commit');
    await pending;
  }
  await folderRace('insert into folder_items(name,type,item_id,parent_id) values (\'Alias\',\'texture\',20,$1)',
    project.rootFolder);
  await query('delete from folder_items where name=\'Alias\'');
  await folderRace('update folder_items set parent_id=$1 where id=$2', other.rootFolder,single.entry);
  await query('update folder_items set parent_id=$1 where id=$2',project.rootFolder,single.entry);
  await commit([single],409);
  const current = find('texture:20',await list());
  await query('insert into projects(name,root_folder) values ($1,$2)','Ambiguous',project.rootFolder);
  await commit([current],403);
  await query('delete from projects where name=\'Ambiguous\'');
  await query(`create function fail_cleanup() returns trigger language plpgsql as $$
    begin raise exception 'Injected failure'; end $$;
    create trigger reject_cleanup before delete on materials for each row execute function fail_cleanup()`);
  await commit([current,find('material:98')],500);
  await query('drop trigger reject_cleanup on materials');
  assert.equal((await query('select * from asset_file_cleanup')).rowCount,0);
  assert.equal((await readFile(join(uploads,'single'))).length,3);
  await commit([current,find('material:98'),find('texture:21')],200);
  assert.ok(find('shader:55',await list()));
  await commit([current],409);
  assert.equal((await readFile(join(uploads,'same'))).length,3);
  const refreshed = await report();
  assert.ok(refreshed.assets.some(a => a.key === 'texture:7') && !refreshed.assets.some(a => a.key === 'texture:20'));

  // A directory at the expected file path makes the first removal fail.
  const retry = join(uploads,'retry');
  await mkdir(retry);
  await writeFile(join(retry,'test'),'x');
  await commit([find('texture:23')],200);
  async function until(sql) {
    for (let i=0; i<100; i++) {
      if ((await query(sql)).rowCount) return;
      await delay(25);
    }
    assert.fail(sql);
  }
  await until('select 1 from asset_file_cleanup where path=\'textures/retry\' and retry_at>now()');
  await rm(retry,{ recursive:true });
  await writeFile(retry,'x');
  await query('update asset_file_cleanup set retry_at=now() where path=\'textures/retry\'');
  await commit([find('texture:22')],409);
  await commit([find('texture:22', await list())],200);
  await until('select 1 where not exists (select from asset_file_cleanup)');
  for (const file of ['single','same','retry']) await assert.rejects(readFile(join(uploads,file)),{code:'ENOENT'});
}
