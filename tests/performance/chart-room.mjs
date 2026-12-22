/* global window, performance */
import { lightmapCharts } from '../../src/Renderer/Drawables/LightmapCharts';
import { reflected } from '../../src/Renderer/Drawables/Mesh';
import { check } from '../inspector/input.mjs';
import { validateCharts } from '../rendering/lightmap-charts.mjs';
import { openRoom } from './environment-room.mjs';
import { drawable } from './room-fixture.mjs';
import { largeReceiver } from './receiver-pass.mjs';
import { atlasAudit } from './atlas-room.mjs';

function audit(nodes) {
  const meshes = new Map();
  let instances = 0, mirrored = 0, triangles = 0, bytes = 0;
  let charts = 0, vertices = 0, splitVertices = 0, skipped = 0;
  const start = performance.now();
  for (const node of nodes) {
    const data = drawable(node).drawable.mesh;
    const result = lightmapCharts(data);
    if (meshes.has(data)) check(result === meshes.get(data), 'Missed geometry reuse');
    meshes.set(data, result);
    if (reflected(node.renderNode.transform)) mirrored++;
    instances += result.charts.length;
    triangles += data.indexCount / 3;
  }
  const elapsedMs = +(performance.now() - start).toFixed(2);
  for (const [data, result] of meshes) {
    validateCharts(data, result);
    const streams = result.copyStreams();
    charts += result.charts.length;
    skipped += streams.skippedTriangles.length;
    vertices += data.vertexCount;
    splitVertices += streams.sourceVertices.length;
    bytes += result.byteLength;
  }
  return { placements: nodes.length, meshes: meshes.size, triangles, mirrored, charts, instances,
    vertices, splitVertices, skipped, bytes, elapsedMs };
}

window.chartRoom = async () => {
  const { study, draw, close } = await openRoom(true);
  try {
    const before = await draw(true);
    const table = study.scene.root.children.find(n => n.sceneObject.name.get() === 'Coffee table');
    const fixed = study.nodes.filter(n => n !== table && !n.isAncestor(table));
    const selected = fixed.filter(largeReceiver);
    const cold = audit(selected);
    const warm = audit(selected);
    const atlas = [16, 32, 64].map(density => atlasAudit(study.scene.root, selected, density));
    const all = audit(study.nodes);
    check(cold.placements === 50 && cold.triangles === 4312 && !cold.skipped, 'Unexpected receiver set');
    check(before === await draw(true), 'Chart preparation changed room pixels');
    return { cold, warm, all, atlas };
  } finally {
    await close();
  }
};
