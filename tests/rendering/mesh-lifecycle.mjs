export const lifecycleCycles = 10;

// Keep only numeric snapshots from one pass. Compare in order because a stage
// can occur repeatedly, including on both paths through project closure.
export async function measureLifecycle({ counts, ownership, resetPeak }, run) {
  const baseline = [];
  let summary;
  for (let cycle = 0; cycle < lifecycleCycles; cycle++) {
    const before = { ...counts };
    const gpu = resetPeak();
    let index = 0;
    let final;
    let cpuGeometryBytes = 0;
    let cpuInstanceBytes = 0;
    function compare(stage, state) {
      const sample = { stage, state };
      if (!cycle) baseline.push(sample);
      else if (JSON.stringify(baseline[index]) !== JSON.stringify(sample)) {
        throw new Error(`Mesh cycle ${cycle + 1}, checkpoint ${index + 1} expected ` +
          JSON.stringify(baseline[index]) + ', got ' + JSON.stringify(sample));
      }
      index++;
    }
    function snapshot(stage, bindings) {
      const state = ownership(stage, bindings);
      cpuGeometryBytes = Math.max(cpuGeometryBytes, state.cpuGeometryBytes);
      cpuInstanceBytes = Math.max(cpuInstanceBytes, state.cpuInstanceBytes);
      final = state;
      compare(stage, state);
      return state;
    }
    await run(cycle, snapshot);
    const peak = {
      cpuGeometryBytes, cpuInstanceBytes, gpuGeometryBytes: gpu.geometryBytes, gpuInstanceBytes: gpu.instanceBytes,
    };
    const allocations = {};
    for (const key of ['builds', 'buffers', 'bytes', 'instanceBuffers', 'allocatedInstanceBytes']) {
      allocations[key] = counts[key] - before[key];
    }
    if (!final || Object.values(final).some(value => value !== 0)) {
      throw new Error('Mesh lifecycle ended with live resources or work');
    }
    summary = { cycles: lifecycleCycles, checkpoints: index, peak, allocations, final };
    compare('Cycle summary', summary);
    if (index !== baseline.length) throw new Error('Incomplete mesh lifecycle cycle ' + (cycle + 1));
  }
  return summary;
}
