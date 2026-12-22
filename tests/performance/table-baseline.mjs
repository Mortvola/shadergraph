/* global window */
import { mat4 } from 'wgpu-matrix';
import { check } from '../inspector/input.mjs';
import { openRoom } from './environment-room.mjs';
import { counters } from './render-counters.mjs';
import { drawable, names } from './room-fixture.mjs';

export function inventory(nodes) {
  const batches = nodes.flatMap(node => {
    const edge = node.probeSurface?.edgeDrawable;
    return edge ? [drawable(node).drawable, edge.drawable] : [drawable(node).drawable];
  });
  const unique = [...new Set(batches.map(batch => batch.resource))];
  const shapes = {};
  for (const node of nodes) {
    const type = node.meshRuntime?.geometry.type ?? 'Cube';
    shapes[type] = (shapes[type] ?? 0) + 1;
  }
  return {
    placements: nodes.length, shapes, batches: new Set(batches).size, surfaces: unique.length,
    triangles: batches.reduce((n, batch) => n + batch.indexCount / 3, 0),
    uniqueTriangles: unique.reduce((n, r) => n + r.data.indexCount / 3, 0),
    bufferBytes: unique.reduce((n, r) => n + r.vertexBuffer.size + r.normalBuffer.size
      + r.texcoordBuffer.size + r.indexBuffer.size, 0),
  };
}

// Project actual vertices onto the table's local axes, retaining world scale.
export function bounds(root, nodes) {
  const base = root.renderNode.transform;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const inverse = mat4.inverse(base);
  for (const node of nodes) {
    const mesh = drawable(node).drawable.mesh;
    const vertices = new Float32Array(mesh.vertexCount * 4);
    mesh.copyTo('vertices', vertices.buffer);
    const m = mat4.multiply(inverse, node.renderNode.transform);
    for (let axis = 0; axis < 3; axis++) {
      const offset = axis * 4;
      const scale = Math.hypot(base[offset], base[offset + 1], base[offset + 2]);
      for (let i = 0; i < vertices.length; i += 4) {
        const x = scale * (m[axis] * vertices[i] + m[axis + 4] * vertices[i + 1]
          + m[axis + 8] * vertices[i + 2] + m[axis + 12]);
        min[axis] = Math.min(min[axis], x);
        max[axis] = Math.max(max[axis], x);
      }
    }
  }
  return { min: min.map(x => +x.toFixed(5)), max: max.map(x => +x.toFixed(5)) };
}

export async function measureTable(placements = 1205, review, compare = false) {
  const room = await openRoom(true, placements);
  const { study, draw, close, device } = room;
  try {
    const table = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table');
    const lamp = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Entrance fixture 3000 K');
    const light = lamp.sceneObject.components.Light;
    light.applyModifications({ ...light.toDescriptor(), lightingMode: 'Physical', luminousFlux: 1800,
      useTemperature: true, temperatureK: 3000, color: [1, 1, 1, 1] }, true);
    const nodes = [];
    function visit(n) {
      if (drawable(n)) nodes.push(n);
      n.children.forEach(visit);
    }
    visit(table);
    check(nodes.length && table.renderNode.enabled, 'Missing table');
    // Use explicit roles so the book and loose music cannot set the measured height.
    const props = new Set(['Loose score', 'Jacket', 'Text block', 'Gold foil', 'Cover illustration',
      'Cover band', 'Title panel', 'Cover lettering', 'Spine', 'Program under anthology']);
    const topParts = new Set(['Inlaid top', 'Bullnose edge', 'Bead', 'Marquetry panel',
      'Shaped corner lip', 'Shaped corner veneer', 'Polished end lip', 'Polished side lip']);
    const nameOf = n => n.sceneObject.name.get();
    const furniture = nodes.filter(n => !props.has(nameOf(n)));
    const top = furniture.filter(n => topParts.has(nameOf(n)));
    const feet = furniture.filter(n => nameOf(n) === 'Foot');
    check(feet.length === 4 && nodes.every(n => n.renderNode.active), 'Unexpected table assembly');
    const background = [];
    async function without(group) {
      try {
        for (const n of group) n.renderNode.enabled = false;
        check(nodes.every(n => n.renderNode.active !== group.includes(n)), 'Hidden ancestor changed the sample');
        // Restore identical pixels with both assemblies hidden, including shadows.
        if (compare && group === top) background.push(await draw(true));
        else await draw();
        return await counters(device.queue, draw);
      } finally {
        for (const n of group) n.renderNode.enabled = true;
      }
    }
    const views = [];
    for (const name of names) {
      study.select(name);
      Object.assign(study.scene.defaultCameraRuntime, { colorPipeline: 'Linear HDR', exposureMode: 'Manual',
        exposureEV: 0, whiteBalanceK: 3000, tint: 0, toneMapping: 'Reinhard Shoulder' });
      const image = await draw(true);
      const present = await counters(device.queue, draw);
      const withoutTop = await without(top);
      const withoutFurniture = await without(furniture);
      const hidden = await without(nodes);
      check(image === await draw(true), 'Table did not restore');
      views.push({ name, image, present, withoutTop, withoutFurniture, hidden });
    }
    const describe = group => ({ ...inventory(group), bounds: bounds(table, group) });
    const extra = await review?.(room, table, top);
    return { ...extra, ...(compare && { background }), views, room: inventory(study.nodes),
      assembly: describe(nodes), furniture: describe(furniture),
      top: describe(top), feet: feet.map(n => bounds(table, [n]).min[1]),
      topParts: Object.fromEntries([...topParts].map(name => [name, top.filter(n => nameOf(n) === name).length])) };
  } finally {
    await close();
  }
}

window.tableBaseline = () => measureTable();
