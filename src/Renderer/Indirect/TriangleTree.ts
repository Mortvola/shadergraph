// World-space triangles as A, B-A, C-A and outward unit normal. The source
// triangle order stays intact for atlas rasterization, only the BVH reorders.
export const stride = 12;
export type Vec = [number, number, number];
const leafSize = 8;

export class TriangleTree {
  readonly triangles: Float64Array;
  private readonly order: Uint32Array;
  private readonly bounds: Float64Array;
  private readonly nodes: Int32Array;
  private readonly stack = new Int32Array(64);
  private used = 0;
  distance = Infinity;

  constructor(triangles: Float64Array) {
    this.triangles = triangles;
    const count = triangles.length / stride;
    this.order = new Uint32Array(count);
    for (let i = 0; i < count; i++) this.order[i] = i;
    const capacity = 2 * Math.max(1, count);
    this.bounds = new Float64Array(capacity * 6);
    this.nodes = new Int32Array(capacity * 2);
    if (count) this.build(0, count, 0);
  }

  get bytes() {
    return this.triangles.byteLength + this.order.byteLength + this.bounds.byteLength
      + this.nodes.byteLength + this.stack.byteLength;
  }

  private build(start: number, end: number, depth: number): number {
    const { triangles: t, bounds: b, nodes, order } = this;
    const node = this.used++, offset = node*6;
    b.fill(Infinity, offset, offset+3);
    b.fill(-Infinity, offset+3, offset+6);
    for (let j = start; j < end; j++) {
      const base = order[j]*stride;
      for (let k = 0; k < 3; k++) {
        const i = base+k, p = offset+k;
        b[p] = Math.min(b[p], t[i] + Math.min(0, t[i+3], t[i+6]));
        b[p+3] = Math.max(b[p+3], t[i] + Math.max(0, t[i+3], t[i+6]));
      }
    }
    if (end-start <= leafSize || depth === 60) {
      nodes[2*node] = ~start;
      nodes[2*node+1] = end;
      return node;
    }
    let axis = 0;
    for (let k = 1; k < 3; k++) {
      if (b[offset+k+3]-b[offset+k] > b[offset+axis+3]-b[offset+axis]) axis = k;
    }
    const pivot = 1.5 * (b[offset+axis] + b[offset+axis+3]);
    let split = start;
    for (let j = start; j < end; j++) {
      const index = order[j], i = index*stride + axis;
      if (3*t[i] + t[i+3] + t[i+6] < pivot) {
        order[j] = order[split];
        order[split++] = index;
      }
    }
    if (split === start || split === end) split = (start+end) >>> 1;
    nodes[2*node] = this.build(start, split, depth+1);
    nodes[2*node+1] = this.build(split, end, depth+1);
    return node;
  }

  // Allocation-free nearest hit, or early exit for a finite visibility segment.
  hit(p: Vec, d: Vec, limit = Infinity, any = false) {
    this.distance = limit;
    if (!this.order.length) return -1;
    const { stack, nodes, bounds, order, triangles: t } = this;
    let top = 1, result = -1;
    stack[0] = 0;
    walk: while (top) {
      const node = stack[--top];
      let near = 0, far = this.distance;
      for (let k = 0; k < 3; k++) {
        const i = node*6 + k;
        if (!d[k]) {
          if (p[k] < bounds[i] || p[k] > bounds[i+3]) continue walk;
        } else {
          const a = (bounds[i]-p[k])/d[k], b = (bounds[i+3]-p[k])/d[k];
          near = Math.max(near, Math.min(a,b));
          far = Math.min(far, Math.max(a,b));
          if (near > far) continue walk;
        }
      }
      const first = nodes[node*2], last = nodes[node*2+1];
      if (first >= 0) {
        stack[top++] = last;
        stack[top++] = first;
        continue;
      }
      for (let j = ~first; j < last; j++) {
        const id = order[j], i = id*stride;
        const det = -(d[0]*t[i+9] + d[1]*t[i+10] + d[2]*t[i+11]);
        if (Math.abs(det) < 1e-12) continue;
        const x = p[0]-t[i], y = p[1]-t[i+1], z = p[2]-t[i+2];
        const distance = (x*t[i+9] + y*t[i+10] + z*t[i+11])/det;
        if (distance <= 1e-7 || distance >= this.distance) continue;
        const ax = t[i+3], ay = t[i+4], az = t[i+5], bx = t[i+6], by = t[i+7], bz = t[i+8];
        const hx = d[1]*bz-d[2]*by, hy = d[2]*bx-d[0]*bz, hz = d[0]*by-d[1]*bx;
        const inv = 1/(ax*hx+ay*hy+az*hz);
        const u = (x*hx+y*hy+z*hz)*inv;
        if (!(u >= -1e-9 && u <= 1.000000001)) continue;
        const v = (d[0]*(y*az-z*ay)+d[1]*(z*ax-x*az)+d[2]*(x*ay-y*ax))*inv;
        if (!(v >= -1e-9 && u+v <= 1.000000001)) continue;
        this.distance = distance;
        if (any) return id;
        result = id;
      }
    }
    return result;
  }
}
