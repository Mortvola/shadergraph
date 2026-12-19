import { check } from '../inspector/input.mjs';

// Exercise the public placement handles after the timed series and captures.
// Watch both GPU buffers so a correct private upload cannot mask a shared write.
export async function checkRoomRuntime(nodes, queue, draw, batches, ctx) {
  const initial = batches();
  const pixels = () => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
  const baseline = pixels();
  const placements = new Map();
  for (const node of nodes) {
    const material = node.meshDrawable.material;
    if (!placements.has(material)) placements.set(material, []);
    placements.get(material).push(node);
  }
  const results = {};
  for (const [slot, fields] of [
    ['cubeRuntime', ['Gain', 'BaseRoughness', 'ClearCoat', 'CoatRoughness']],
    ['meshRuntime', ['Gain', 'Metallic', 'Roughness']],
  ]) {
    const entry = [...placements].find(([m, group]) => group.length > 1 && group.some(n => n[slot]) &&
      fields.every(field => Number.isFinite(m.fragBindings.defaults?.[field])));
    check(entry, 'No shared room finish for ' + slot);
    const [shared, group] = entry;
    const target = group.find(n => n[slot]);
    const sibling = group.find(n => n !== target);
    const local = target[slot].material;
    const other = (sibling.meshRuntime ?? sibling.cubeRuntime).material;
    const handles = fields.map(field => local.parameter(field));
    const defaults = fields.map(field => shared.fragBindings.defaults[field]);
    const checkSibling = () => check(sibling.meshDrawable.material === shared &&
      fields.every((field, i) => other.parameter(field).value === defaults[i]), 'Sibling finish changed');
    check(handles.every((h, i) => h?.value === defaults[i]), 'Incorrect runtime defaults');
    checkSibling();
    const writes = [];
    const write = queue.writeBuffer;
    const view = shared.fragBindings.stageBindings.structuredView;
    queue.writeBuffer = function(buffer, offset, data, ...args) {
      // The pipeline reuses this scratch buffer. Read it at submission time.
      const values = data === view.arrayBuffer ? fields.map(field => view.views[field][0]) : undefined;
      writes.push({ buffer, values });
      return write.call(this, buffer, offset, data, ...args);
    };
    let binding;
    const sample = async changed => {
      writes.length = 0;
      await draw();
      const count = writes.length;
      const current = target.meshDrawable.material;
      binding ??= current;
      check(current === binding && current !== shared && current.pipeline === shared.pipeline,
        'Unexpected private finish or pipeline replacement');
      checkSibling();
      check(writes.length === count && !writes.some(w => w.buffer === shared.fragBindings.uniformsBuffer),
        'Unexpected shared upload or late write');
      const uploads = writes.filter(w => w.buffer === current.fragBindings.uniformsBuffer);
      check(uploads.length === Number(changed), 'Unexpected room finish uploads for ' + slot);
      if (changed) {
        check(handles.every((handle, i) => handle.value === uploads[0].values?.[i]), 'Misplaced finish uniform');
      }
    };
    try {
      for (const base of [0.125, 0.5]) {
        // Distinct, exactly representable values catch crossed field bindings.
        const edit = () => handles.forEach((handle, i) => { handle.value = base + i / 8; });
        edit();
        await sample(true);
        edit();
        await sample(false);
      }
      results[slot] = fields;
    } finally {
      queue.writeBuffer = write;
      for (const handle of handles) handle.reset();
      await draw(true);
    }
    check(!pixels().some((v, i) => v !== baseline[i]), 'Runtime reset changed the room image');
    check(target.meshDrawable.material === shared && batches() === initial &&
      handles.every((h, i) => h.value === defaults[i]), 'Reset did not restore sharing');
  }
  return results;
}
