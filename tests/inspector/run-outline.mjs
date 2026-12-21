import assert from 'node:assert/strict';
import console from 'node:console';
import { runBrowser } from '../browser.mjs';

await runBrowser('tests/inspector/outline.jsx', async ({ evaluate, page }) => {
  await evaluate('window.verifyOutline()');
  const settle = () => evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  const mouse = (type, x, y) => page('Input.dispatchMouseEvent',
    { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const center = name => evaluate(`(() => {
    const r = document.querySelector('circle[aria-label="${name}"]').getBoundingClientRect();
    return [r.x + r.width/2, r.y + r.height/2];
  })()`);
  async function click(label) {
    await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === '${label}').click()`);
    await settle();
  }
  await evaluate('document.querySelector("input").select()');
  await page('Input.insertText', { text: '-0.35' });
  for (const type of ['keyDown', 'keyUp']) {
    await page('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  }
  await settle();
  assert.equal(await evaluate('document.activeElement.ariaLabel'), 'Position Z');
  assert.equal(await evaluate('outline.count'), 1);
  await evaluate('outline.reset()');
  await settle();

  const [left, bottom] = await center('Knot 1');
  const [right, top] = await center('Knot 3');
  await mouse('mousePressed', left, bottom);
  await mouse('mouseMoved', left + 10, bottom - 10);
  await mouse('mouseMoved', right + 10, (bottom + top) / 2);
  await mouse('mouseReleased', right + 10, (bottom + top) / 2);
  await settle();
  assert(await evaluate('!outline.preview && !outline.count && !!document.querySelector("[role=alert]")'));

  async function drag(name, dx, dy, interrupt) {
    const [x, y] = await center(name);
    await mouse('mousePressed', x, y);
    await mouse('mouseMoved', x + dx / 2, y + dy / 2);
    await mouse('mouseMoved', x + dx, y + dy);
    await settle();
    assert(await evaluate('!!outline.preview'), name + ' did not preview');
    if (interrupt) {
      await interrupt();
      await settle();
      assert(await evaluate('!outline.preview'));
    }
    await mouse('mouseReleased', x + dx, y + dy);
    await settle();
    assert(await evaluate('!outline.preview'));
  }
  await drag('Knot 1', 15, -10, () => page('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' }));
  await drag('Knot 1', 15, -10, () => evaluate('outline.replace()'));
  assert.equal(await evaluate('outline.count'), 0);
  await drag('Knot 1', 15, -10);
  assert.equal(await evaluate('outline.count'), 1);
  await click('Curve');
  await drag('outgoing handle', 4, -24);
  assert.equal(await evaluate('outline.count'), 3);
  await click('Add');
  const [x, y] = await center('Knot 1');
  await mouse('mousePressed', x + 90, y - 66);
  await mouse('mouseReleased', x + 90, y - 66);
  await settle();
  assert.equal(await evaluate('outline.outline.length'), 5);
  await drag('Knot 2', 4, 6, () => evaluate('outline.dispose()'));
  assert.equal(await evaluate('outline.count'), 4);

  await evaluate('window.verifyTable()');
  const baseline = await evaluate('checkTableSample()');
  await drag('outgoing handle', -10, 3, async () => {
    assert.notEqual(await evaluate('checkTableSample()'), baseline);
    await page('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
  });
  assert.equal(await evaluate('checkTableSample()'), baseline);
  await drag('outgoing handle', -10, 3);
  assert.equal(await evaluate('outline.count'), 1);
  assert.notEqual(await evaluate('checkTableSample()'), baseline);
  await click('Split');
  assert.equal(await evaluate('outline.outline.length'), 17);
  await evaluate('checkTableSample()');
  await evaluate('outline.dispose()');
});
console.log('Outline editor checks passed');
