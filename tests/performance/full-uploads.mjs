// Only in the disposable benchmark profile. Reproduce the R9.1 full prefix writes.
export function full(queue) {
  queue.writeBuffer(this.modelMatrixBuffer, 0, this.modelMatrices, 0, this.numInstances * 16);
  queue.writeBuffer(this.inverseModelMatrixBuffer, 0, this.inverseModelMatrices, 0, this.numInstances * 16);
  queue.writeBuffer(this.instanceColorBuffer, 0, this.instanceInfo.arrayBuffer, 0, this.numInstances * 32);
}
