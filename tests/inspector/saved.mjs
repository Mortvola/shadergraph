/* global fetch */
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { omitFont, runBrowser } from '../browser.mjs';
import { tabletop } from '../performance/table-candidate.mjs';
import { lifecycleCycles } from '../rendering/mesh-lifecycle.mjs';
import { lathes, rotations } from '../rendering/showcase/studio.mjs';
import createScene from '../scene-history/create-scene.cjs';

const { HISTORY_TEST_ORIGIN: origin, GAME_SERVER_DIR, DB_HOST, DB_PORT, DB_USER, DB_DATABASE } = process.env;
if (!origin) throw new Error('Run npm run test:inspector-saved with the temporary database.');
const { Client } = createRequire(join(GAME_SERVER_DIR, 'package.json'))('pg');
const db = new Client({ host: DB_HOST, port: Number(DB_PORT), user: DB_USER, database: DB_DATABASE });

async function request(path, body, method = 'POST') {
  const response = await fetch(origin + '/api/' + path, {
    method, headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

await db.connect();
try {
  const project = await request('projects');
  const world = await createScene(db, 'Stage');
  const stage = await createScene(db, 'Geometry');
  const rig = await createScene(db, 'Rig');
  const box = await createScene(db, 'Box');
  const emitter = await createScene(db, 'Emitter');
  // Deletion history consumes the scene. Give each pass an independent saved tree.
  const lifetimes = [];
  for (let i = 0; i < lifecycleCycles; i++) lifetimes.push(await createScene(db, 'Mesh ownership ' + i));
  const meshStage = await createScene(db, 'Mesh stage');
  const panel = await createScene(db, 'Panel');
  const rack = await createScene(db, 'Rack');
  const workshop = await createScene(db, 'Workshop');
  const sweepStage = await createScene(db, 'Sweep study');
  const sweep = await createScene(db, 'Swept tabletop');
  const bank = await createScene(db, 'Panel bank');
  const overflowStage = await createScene(db, 'Overflow stage');
  const gallery = await createScene(db, 'Gallery');
  const display = await createScene(db, 'Display');
  const table = await createScene(db, 'Table');
  const leg = await createScene(db, 'Lathe leg');
  const frame = await createScene(db, 'Lathe frame');
  const room = await createScene(db, 'Nested lathes');
  const latheStage = await createScene(db, 'Lathe studio');
  const turnings = [];
  for (const [name] of lathes) turnings.push(await createScene(db, name));
  const shapes = rotations.map(([, geometry]) => geometry);
  const models = [];
  for (const [name] of rotations) models.push(await createScene(db, name));
  const { clip } = await request('animation-clips', {
    name: 'Slide', parentId: project.rootFolder, projectId: project.id,
    descriptor: { schemaVersion: 1, frameRate: 30, duration: 2, loop: false, tracks: [] },
  });
  const assets = [
    world, stage, rig, box, emitter, ...lifetimes, meshStage, panel, rack, workshop, bank, overflowStage, gallery,
    sweepStage, sweep, display, table, leg, frame, room, latheStage, ...turnings, ...models,
  ];
  for (const asset of assets) {
    const type = [world, stage, ...lifetimes, meshStage, workshop, overflowStage, gallery,
      table, room, latheStage, sweepStage]
      .includes(asset)
      ? 'scene' : 'tree-node';
    await db.query('insert into folder_items(name,type,item_id,parent_id) values ($1,$2,$3,$4)',
      [asset.name, type, asset.id, project.rootFolder]);
    const components = { Transform: {} };
    if (asset === stage || asset === meshStage) {
      components.Light = { lightType: 'directional', castShadows: true };
    }
    if (asset === sweep) components.Mesh = { geometry: tabletop(0.040386815361173056) };
    if (asset === panel) {
      components.Transform.translate = [0, 1, 0];
      components.Mesh = { geometry: { type: 'box', bevelRadius: 0.25 } };
    }
    if (asset === world) {
      components.Light = { lightType: 'directional' };
      components.Camera = {};
    }
    if (asset === world || asset === box) {
      components.AnimationPlayer = { autoplay: clip.id, speed: 1 };
    }
    if (asset === emitter) {
      components.ParticleSystem = { emissions: { rate: 12 }, renderer: { enabled: false } };
    }
    if (asset === box) {
      components.Transform.translate = [3, 1, 0];
      components.Cube = {};
      components.ReflectionProbe = {};
      components.Camera = {};
    }
    for (const [type, props] of Object.entries(components)) {
      await db.query('insert into components(scene_object_id,type,props) values ($1,$2,$3)',
        [asset.objectId, type, JSON.stringify(props)]);
    }
  }
  const place = (parent, prefab) => request('tree-nodes/' + parent.id, {
    parentNodeId: parent.rootNodeId, modifierNodeId: null, pathId: null, subSceneId: prefab.id,
  });
  for (const lifetime of lifetimes) {
    const addObject = (name, component) => request('scene-objects/' + lifetime.id, {
      parentNodeId: lifetime.rootNodeId, modifierNodeId: null, pathId: null, name, component,
    });
    const mesh = { type: 'Mesh', props: {} };
    await addObject('Group', mesh);
    await addObject('Board', mesh);
    const { root: wrapper } = await addObject('Wrapper');
    await place(lifetime, box);
    await place({ id: lifetime.id, rootNodeId: wrapper.id }, box);
  }
  for (const [i, model] of models.entries()) {
    await request('scene-objects/' + model.objectId + '/components/Mesh/presence', {
      previous: null, value: { geometry: shapes[i] },
    }, 'PUT');
    await place(display, model);
  }
  for (let i = 0; i < 20; i++) await place(gallery, display);
  for (const [i, model] of turnings.entries()) {
    await request('scene-objects/' + model.objectId + '/components/Mesh/presence', {
      previous: null, value: { geometry: lathes[i][1] },
    }, 'PUT');
    for (let j = 0; j < (i === 0 ? 4 : 1); j++) await place(latheStage, model);
  }
  const profile = [[0.2, 0], [0.2, 1], [0.4, 1], [0.4, 2]].map(([radius, height]) =>
    ({ radius, height, sharp: height === 1 }));
  await request('scene-objects/' + leg.objectId + '/components/Mesh/presence', {
    previous: null, value: { geometry: { type: 'lathe', profile, radialSegments: 16, capBottom: true, capTop: true } },
  }, 'PUT');
  for (let i = 0; i < 4; i++) await place(table, leg);
  await place(frame, leg);
  await place(room, frame);
  await place(room, frame);
  await place(room, leg);
  await place(rig, box);
  await place(rig, emitter);
  await place(world, rig);
  await place(world, rig);
  await place(stage, box);
  await place(stage, box);
  await place(meshStage, panel);
  await place(meshStage, panel);
  await place(rack, panel);
  for (let i = 0; i < 100; i++) await place(sweepStage, sweep);
  for (let i = 0; i < 100; i++) await place(workshop, rack);
  for (let i = 0; i < 32; i++) await place(bank, panel);
  for (let i = 0; i < 32; i++) await place(overflowStage, bank);
  await request('scenes/' + world.id + '/lighting-presets', {
    expectedRevision: 0, lightingPresets: [{ version: 1, id: 'evening', name: 'Evening', lights: [{
      id: 'key', target: { nodeId: null, instancePath: [] }, lightType: 'directional', lightingMode: 'Legacy',
      enabled: true, color: [1, 0.5, 0.2, 1], useTemperature: false, temperatureK: 3000, intensity: 0.4,
    }] }],
  }, 'PATCH');
  const cubeProps = async () => (await db.query(
    'select props, xmin::text from components where scene_object_id = $1 and type = $2', [box.objectId, 'Cube'],
  )).rows;
  const original = await cubeProps();
  const fixtures = JSON.stringify({ world, stage, lifetimes, meshStage, workshop, gallery, shapes, table,
    sweepStage, overflowStage, latheStage, projectId: project.id });
  const geometry = await runBrowser('tests/rendering/saved-geometry.mjs', ({ evaluate }) =>
    evaluate(`window.verifySavedGeometry(${fixtures})`),
  [omitFont], 'es', origin);
  assert.deepEqual(await cubeProps(), original, 'Loading and live edits rewrote the source Cube');
  console.log('Geometry retention trials', JSON.stringify(geometry.retention));
  console.log('Mesh editing trials', JSON.stringify(geometry.stress));
  console.log('Mesh lifecycle trials', JSON.stringify(geometry.lifecycle));
  console.log('Mesh scene switching', JSON.stringify(geometry.switching));
  console.log('Saved geometry checks passed', geometry);
  const args = JSON.stringify({ world, meshStage, table, frame, room, legacyBox: box,
    projectId: project.id, clipId: clip.id });
  const result = await runBrowser('tests/inspector/saved.jsx', async ({ evaluate, page }) => {
    // Trusted browser events exercise pointer capture, tab order and native button activation.
    let step = await evaluate(`(async () => {
      window.waitForInput = () => new Promise(resolve => { window.readyInput = resolve; });
      const input = window.waitForInput();
      const send = request => new Promise(resolve => {
        window.finishInput = resolve;
        window.readyInput(request);
      });
      window.savedChecks = window.verifySavedInspector(${args}, pointer => send({ pointer }),
        (key, shift) => send({ key, shift }));
      return Promise.race([input, window.savedChecks]);
    })()`);
    while (step.pointer || step.key) {
      if (step.key) {
        const { key, shift } = step;
        const windowsVirtualKeyCode = { Tab: 9, Enter: 13, Escape: 27, ' ': 32, End: 35, Home: 36,
          ArrowUp: 38, ArrowDown: 40 }[key];
        const params = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode, modifiers: shift ? 8 : 0 };
        await page('Input.dispatchKeyEvent', { ...params, type: 'keyDown',
          text: key === 'Enter' ? '\r' : key === ' ' ? ' ' : '' });
        await page('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
      } else {
        const { x, y, outside, button = 'left', escape, command } = step.pointer;
        const buttons = button === 'middle' ? 4 : 1;
        const mouse = (type, x, buttons) => page('Input.dispatchMouseEvent',
          { type, x, y, buttons, button, modifiers: command ? 4 : 0, clickCount: 1 });
        await mouse('mousePressed', x, buttons);
        if (!command) await mouse('mouseMoved', outside, buttons);
        if (escape) {
          await page('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
          await page('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
        }
        await mouse('mouseReleased', command ? x : outside, 0);
      }
      step = await evaluate(`(() => {
        const input = window.waitForInput();
        window.finishInput();
        return Promise.race([input, window.savedChecks]);
      })()`);
    }
    return step;
  }, [omitFont], 'es', origin);
  const source = await db.query(
    'select props from components where scene_object_id = $1 and type = $2', [emitter.objectId, 'ParticleSystem']);
  assert.equal(source.rows[0].props.emissions.rate, 37);
  assert.equal(source.rows[0].props.renderer.enabled, false);
  const locals = await db.query(
    'select scene_object->($2::text) as props from node_modifications where scene_id = $1 and scene_object ? $2',
    [world.id, 'ParticleSystem']);
  assert.deepEqual(locals.rows, [{ props: { emissions: { enabled: false } } }]);
  const overrides = await db.query(
    `select scene_object from node_modifications where scene_id = $1
      and (scene_object ? 'AnimationPlayer' or scene_object ? 'name')`, [world.id]);
  assert.deepEqual(overrides.rows, [{ scene_object: { name: 'Lead box', AnimationPlayer: { autoplay: null } } }]);
  const cameras = await db.query(
    'select default_camera as camera from scenes where id=$1', [world.id]);
  assert.equal(cameras.rows[0].camera.nodeId, box.rootNodeId);
  assert.equal(cameras.rows[0].camera.instancePath.length, 2);
  assert.equal((await db.query('select id from node_modifications where scene_object ? \'Camera\'')).rowCount, 0);
  const players = await db.query(
    'select props from components where scene_object_id in ($1,$2) and type=\'AnimationPlayer\'',
    [world.objectId, box.objectId]);
  assert.equal(players.rowCount, 2);
  for (const { props } of players.rows) {
    assert.equal('clips' in props, false);
    assert.equal(props.autoplay, clip.id);
  }
  // Only the two intended sparse overrides should survive the nested history checks.
  const meshOverrides = async scene => (await db.query(
    'select scene_object->\'Mesh\' as props from node_modifications where scene_id = $1 and scene_object ? \'Mesh\'',
    [scene.id])).rows;
  const corrected = profile.map(point => ({ ...point }));
  corrected[0].radius = 0.5;
  corrected[1].height = 0.5;
  assert.deepEqual(await meshOverrides(frame), [{ props: { geometry: { capBottom: false, profile: corrected } } }]);
  assert.deepEqual(await meshOverrides(room), [{ props: { geometry: { capBottom: true } } }]);
  const baseLeg = await db.query(
    'select props from components where scene_object_id = $1 and type = \'Mesh\'', [leg.objectId]);
  assert.deepEqual(baseLeg.rows[0].props.geometry.profile, profile);
  console.log('Saved Inspector checks passed', result);
} finally {
  await db.end();
}
