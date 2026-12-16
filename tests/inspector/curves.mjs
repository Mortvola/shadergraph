/* global document, PointerEvent, KeyboardEvent, DOMPoint */

export function curveControls({ scene, check, settle }) {
  const graph = () => document.querySelector('svg[aria-label="Curve graph"]');
  const range = end => document.querySelector('[aria-label="Range ' + end + '"]');
  const key = name => graph().querySelector('[aria-label="' + name + '"]');
  const escape = () => graph().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  // Synthetic pointer events do not establish browser capture. Hit test the
  // actual SVG, then deliver the remaining events to its capture target.
  function pointer(name, x = 0, y = 0, expected) {
    const svg = graph();
    const box = svg.querySelector('rect').getBBox();
    const point = new DOMPoint(x * box.width, (1 - y) * box.height).matrixTransform(svg.getScreenCTM());
    let target = svg;
    if (name === 'pointerdown') {
      target = document.elementFromPoint(point.x, point.y);
      check(target === key(expected), 'Expected ' + expected + ', hit ' + target?.outerHTML.slice(0, 100));
      svg.setPointerCapture = () => {};
    }
    target.dispatchEvent(new PointerEvent(name, {
      pointerId: 1, pointerType: 'mouse', bubbles: true, cancelable: true, clientX: point.x, clientY: point.y,
    }));
  }
  const down = (name = 'Curve 2 key 1', value = 1) => pointer('pointerdown', 0, value, name);
  const release = async () => {
    pointer('pointerup');
    await scene.pendingSaves;
    await settle();
  };

  return { graph, range, key, escape, pointer, down, release };
}

export async function verifyCurves({
  scene, server, first, second, control, blue, check, settle, click, history, menu, edit, type, finish, select,
}) {
  const speed = node => node.sceneObject.components.ParticleSystem.startSpeed;
  const local = speed(first);
  const { graph, range, key, escape, pointer, down, release } = curveControls({ scene, check, settle });
  const y = index => local.curve[index].points[0].y;
  const near = (a, b) => Math.abs(a - b) < 0.01;
  const open = async () => {
    const triggers = control('Start Speed').querySelectorAll('button[aria-label="Curves"]');
    check(triggers.length === 1, 'Expected one trigger for both curves');
    await click(triggers[0]);
    check(graph() && key('Curve 1 key 1') && key('Curve 2 key 1')
      && graph().querySelector('path[fill-rule="evenodd"]'), 'Missing shared shaded graph');
  };

  const size = node => node.sceneObject.components.ParticleSystem.startSize;
  const sizeKey = (node, axis) => size(node).values[axis].curve[1].points[0].y;
  const toggleAxes = () => click(control('Start Size').querySelector('input[type=checkbox]'));
  const beforeSize = server.writes.length;
  await click(control('Start Size').querySelector('[aria-label="Y Curves"]'));
  await click([...document.querySelectorAll('button')].find(el => el.textContent === 'Curve 2'));
  down();
  pointer('pointermove', 0, 0.4);
  await settle();
  check(blue('Start Size') && !size(first).override && near(sizeKey(first, 1), 0.4)
    && scene.undoSceneLabel.includes('Start Size'), '3D curve preview feedback');
  escape();
  await settle();
  check(!blue('Start Size') && sizeKey(first, 1) === 1 && server.writes.length === beforeSize,
    '3D curve cancellation');
  down();
  pointer('pointermove', 0, 0.5);
  pointer('pointermove', 0, 0.3);
  await release();
  check(server.writes.length === beforeSize + 1 && size(first).override && sizeKey(second, 1) === 1
    && near(sizeKey(first, 1), 0.3) && sizeKey(first, 0) === 1 && sizeKey(first, 2) === 1,
    '3D drag must commit once and affect only Y');
  await history('undo');
  check(!blue('Start Size') && sizeKey(first, 1) === 1, '3D drag undo');
  await history('redo');
  await edit(range('end'), '6');
  escape();
  await settle();
  await toggleAxes();
  await click(control('Start Size').querySelector('[aria-label="Curves"]'));
  await edit(range('end'), '8');
  escape();
  await settle();
  await toggleAxes();
  const reloaded = (await server.load()).root.children[0].children[0];
  check(size(reloaded).separateAxes && near(sizeKey(reloaded, 1), 0.3)
    && size(reloaded).values.map(axis => axis.curveRange[1]).join() === '8,6,1', 'Hidden axes lost on reload');
  await menu('Start Size', 'Apply to Lamp');
  check(!blue('Start Size') && near(sizeKey(second, 1), 0.3) && size(second).values[0].curveRange[1] === 8,
    'Apply did not transfer the entire distribution');
  await history('undo');
  check(blue('Start Size') && sizeKey(second, 1) === 1, '3D apply undo');
  await menu('Start Size', 'Revert Override');
  check(!blue('Start Size') && sizeKey(first, 1) === 1 && size(first).values.every(axis => axis.curveRange[1] === 1),
    '3D revert lost original distribution');

  await open();
  const initial = server.writes.length;
  const legend = [...document.querySelectorAll('button')].find(el => el.textContent === 'Curve 2');
  await click(legend);
  for (const event of ['pointercancel', 'lostpointercapture', 'Escape']) {
    down();
    pointer('pointermove', 0, 0.35);
    await settle();
    check(near(y(1), 0.35) && y(0) === 1 && blue('Start Speed') && !local.override
      && scene.undoSceneLabel.includes('Start Speed') && server.writes.length === initial, 'Curve preview isolation');
    if (event === 'Escape') escape();
    else pointer(event);
    await settle();
    check(y(1) === 1 && !blue('Start Speed') && server.writes.length === initial, 'Failed ' + event);
  }
  down();
  pointer('pointermove', 0, 0.5);
  pointer('pointermove', 0, 0.25);
  await release();
  check(local.override && near(y(1), 0.25) && y(0) === 1 && speed(second).curve[1].points[0].y === 1
    && server.writes.length === initial + 1, 'Second curve did not commit exactly once');
  down('Curve 1 key 1');
  pointer('pointermove', 0, 0.75);
  await release();
  check(near(y(0), 0.75) && near(y(1), 0.25), 'First curve disturbed the second');
  await history('undo');
  check(y(0) === 1 && near(y(1), 0.25), 'Undo must affect one curve gesture');
  await history('redo');
  check(near(y(0), 0.75), 'Curve redo');
  pointer('pointerdown', 0.1, 0.75, 'Curve 1 rightCtrl 1');
  pointer('pointermove', 0.2, 0.6);
  await release();
  check(near(local.curve[0].points[0].rightCtrl.y, -0.15), 'Tangent edit');
  await edit(range('end'), '2', '23');
  type(range('start'), '-4');
  await finish(range('start'), 'Escape');
  check(local.curveRange.join() === '0,23' && range('start').value === '0', 'Range cancellation');
  escape();
  await settle();
  const saved = (await server.load()).root.children[0].children[0];
  check(speed(saved).curveRange.join() === '0,23' && near(speed(saved).curve[1].points[0].y, 0.25)
    && near(speed(saved).curve[0].points[0].rightCtrl.y, -0.15), 'Curve reload lost keys, handles or range');
  await menu('Start Speed', 'Revert Override');
  check(!blue('Start Speed') && y(0) === 1 && y(1) === 1 && local.curveRange.join() === '0,1',
    'Revert must restore the entire distribution');
  await open();
  const beforeSwitch = server.writes.length;
  down('Curve 1 key 1');
  pointer('pointermove', 0, 0.1);
  await select(second);
  check(!graph() && y(0) === 1 && server.writes.length === beforeSwitch, 'Selection left a curve drag active');
}
