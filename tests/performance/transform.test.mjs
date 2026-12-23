import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { URL } from 'node:url';
import { mat4 } from 'wgpu-matrix';
import TransformRuntime from '../../src/Renderer/TransformRuntime.ts';

// Resolve extensionless TypeScript dependencies just for this CPU-only import.
const hook = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith('.') && !specifier.endsWith('.ts') ? specifier + '.ts' : specifier, context);
  },
});
const { default: RenderNode } = await import('../../src/Renderer/Drawables/SceneNodes/RenderNode.ts');
hook.deregister();

test('a sparse edit skips clean siblings and a parent edit supersedes queued children', () => {
  const root = new RenderNode();
  const nodes = Array.from({ length: 100 }, () => new RenderNode());
  for (const node of nodes) root.addNode(node);
  root.updateTransforms();
  let visits = 0;
  for (const node of nodes) node.updateTransforms = function() {
    visits++;
    RenderNode.prototype.updateTransforms.call(this);
  };
  nodes[0].setPosition(2, 0, 0);
  assert.equal(nodes[0].transform[12], 2);
  nodes[0].setPosition(3, 0, 0);
  root.updateTransforms();
  assert.equal(visits, 1);
  nodes[1].setPosition(5, 0, 0);
  root.setPosition(7, 0, 0);
  root.updateTransforms();
  assert.equal(visits, 101);
  assert.equal(nodes[1].transform[12], 12);
  assert(!root.pendingChildren.some(Boolean));
});

test('seeded independent edits, lazy reads, detachment and partial flushes agree with full traversal', () => {
  let seed = 93;
  const index = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
  const nodes = Array.from({ length: 100 }, () => new RenderNode());
  const live = nodes.map(n => new TransformRuntime(n));
  for (let i = 1; i < nodes.length; i++) nodes[index(i)].addNode(nodes[i]);
  function verify(node, parent, enabled) {
    const m = mat4.translate(parent, node.translate);
    mat4.multiply(m, mat4.fromQuat(node.qRotate), m);
    mat4.scale(m, node.scale, m);
    assert.equal(node.dirty, false);
    assert.deepEqual(node.transform, m);
    assert.equal(node.active, enabled && node.enabled);
    assert(!node.pendingChildren?.some(Boolean));
    for (const child of node.nodes) verify(child, m, enabled && node.enabled);
  }
  for (let round = 0; round < 200; round++) {
    for (let edit = 0; edit < 20; edit++) {
      const i = 1 + index(nodes.length - 1);
      const node = nodes[i];
      switch (index(9)) {
        case 0: node.detachSelf(); break;
        case 1: nodes[index(i)].addNode(node); break;
        case 2: live[i].enabled = !live[i].enabled; break;
        case 3: live[i].setRotation(0, index(20) / 10, 0); break;
        case 4: node.updateTransforms(); break;
        case 5: void live[i].worldMatrix; break;
        case 6: live[i].setScale(index(3) - 1, 1, 1); break;
        default: live[i].translateBy(0.125, -0.25, 0);
      }
    }
    for (const node of nodes) if (!node.parentNode) {
      node.updateTransforms();
      verify(node, mat4.identity(), true);
    }
  }
});

test('manual billboards keep their presentation matrices during ancestor motion', () => {
  const root = new RenderNode();
  const manual = new RenderNode(true);
  root.addNode(manual);
  manual.beginBillboard(mat4.identity(), [2, 3, 4, 1]);
  manual.finishTransform();
  const revision = manual.worldRevision;
  root.updateTransforms();
  root.setPosition(10, 0, 0);
  root.updateTransforms();
  assert.equal(manual.worldRevision, revision);
  assert.equal(manual.transform[12], 2);
});

test('archived browser measurements preserve reference outcomes across all transitions', () => {
  const report = JSON.parse(readFileSync(new URL('rendering-r9.3.json', import.meta.url)));
  for (const shape of ['wide', 'deep']) {
    const { rows, rays, timing, sampledBytes } = report.current[shape];
    const reference = report.previous[shape].rows;
    assert.equal(rays, 2078);
    assert.equal(Object.keys(rows).length, 26);
    for (const [name, row] of Object.entries(rows)) {
      assert.deepEqual(row, { ...reference[name], visited: row.visited });
    }
    assert.equal(rows.idle.visited, 1);
    assert.equal(rows.masked.computed, 0);
    assert.equal(rows.singular.hits, 0);
    assert.equal(rows.hide.visible, 0);
    assert.equal(rows.remove.nodes, 1);
    assert.equal(rows.reattach.visible, 512);
    for (const count of [1, 8, 64, 512]) {
      const row = rows['edit' + count];
      assert.equal(row.visited, count + (shape === 'deep' ? 258 : 2));
      assert.equal(row.computed, count);
      assert.equal(row.refreshed, count);
    }
    for (const { count, ms } of Object.values(timing)) {
      assert(count > 0 && ms.length === 7 && ms.every(n => n >= 0 && Number.isFinite(n)));
    }
    for (const n of Object.values(sampledBytes)) assert(Number.isSafeInteger(n) && n >= 0);
  }
});
