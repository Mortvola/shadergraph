import { vec3, vec4, type Mat4, type Vec3, type Vec4 } from 'wgpu-matrix';
import type Light from '../Renderer/Drawables/Light';
import { degToRad } from '../Renderer/Math';

export type SpotHandleKind = 'inner' | 'outer' | 'aim';
export type SpotHandle = { kind: SpotHandleKind; x: number; y: number; clip: Vec4; radial?: Vec3 };

const ringSegments = 32;
const handleDistances = [1, 0.75, 0.5, 0.25, 0.125];
const clipPlanes = [
  [1, 0, 0, 1], [-1, 0, 0, 1],
  [0, 1, 0, 1], [0, -1, 0, 1],
  [0, 0, 1, 0], [0, 0, -1, 1],
];

function projectSegment(from: Vec4, to: Vec4): string {
  if (!from.every(Number.isFinite) || !to.every(Number.isFinite)) return '';

  // Clip in homogeneous coordinates before dividing by w so the guide
  // stays continuous when the camera crosses the cone or its near plane.
  let start = 0;
  let end = 1;
  for (const plane of clipPlanes) {
    const a = vec4.dot(plane, from);
    const b = vec4.dot(plane, to);
    if (a < 0 && b < 0) return '';
    if (a < 0) start = Math.max(start, a / (a - b));
    if (b < 0) end = Math.min(end, a / (a - b));
    if (start > end) return '';
  }

  const first = vec4.lerp(from, to, start);
  const last = vec4.lerp(from, to, end);
  if (first[3] <= 0 || last[3] <= 0) return '';
  const point = ([x, y, , w]: Vec4) => `${((1 + x / w) * 50).toFixed(3)} ${((1 - y / w) * 50).toFixed(3)}`;
  return `M${point(first)}L${point(last)}`;
}

export function projectSpotLightGuide(
  light: Light, viewProjection: Mat4, draggedHandle?: SpotHandle,
) {
  const origin = light.worldPosition;
  const direction = vec3.normalize(vec3.negate(light.directionToLight));
  if (!vec3.lengthSq(direction)) return;

  const up = Math.abs(direction[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
  const right = vec3.normalize(vec3.cross(up, direction));
  const vertical = vec3.cross(direction, right);
  const { spotRange, spotInnerAngle, spotOuterAngle } = light.props;
  const apex = vec4.transformMat4(origin, viewProjection);

  function ringPath(angle: number) {
    const halfAngle = degToRad(angle * 0.5);
    const center = vec3.addScaled(origin, direction, spotRange * Math.cos(halfAngle));
    const radius = spotRange * Math.sin(halfAngle);
    const ring = Array.from({ length: ringSegments }, (_, index) => {
      const phase = index / ringSegments * 2 * Math.PI;
      const edge = vec3.addScaled(center, right, Math.cos(phase) * radius);
      vec3.addScaled(edge, vertical, Math.sin(phase) * radius, edge);
      return vec4.transformMat4([edge[0], edge[1], edge[2], 1], viewProjection);
    });

    let path = '';
    for (let i = 0; i < ring.length; i++) {
      path += projectSegment(ring[i], ring[(i + 1) % ring.length]);
      if (i % (ringSegments / 4) === 0) path += projectSegment(apex, ring[i]);
    }
    return path;
  }

  function makeHandle(kind: SpotHandleKind, ray: Vec3, radial?: Vec3): SpotHandle | undefined {
    for (const fraction of handleDistances) {
      const point = vec3.addScaled(origin, ray, spotRange * fraction);
      const clip = vec4.transformMat4([point[0], point[1], point[2], 1], viewProjection);
      const [x, y, z, w] = clip;
      if (w > 0 && z >= 0 && z <= w && Math.abs(x) <= w * 0.97 && Math.abs(y) <= w * 0.97) {
        return { kind, x: (1 + x / w) * 50, y: (1 - y / w) * 50, clip, radial };
      }
    }
  }

  // Place the angle handles on opposite sides of the beam, using the camera
  // right axis so the handles are easy to separate on screen.
  const cameraRight = vec3.normalize([viewProjection[0], viewProjection[4], viewProjection[8]]);
  const sideways = vec3.addScaled(cameraRight, direction, -vec3.dot(cameraRight, direction));
  const outerRadial = vec3.lengthSq(sideways) > 0.001 ? vec3.normalize(sideways) : right;
  function angleHandle(kind: 'inner' | 'outer', angle: number) {
    const radial = draggedHandle?.kind === kind && draggedHandle.radial
      ? draggedHandle.radial
      : kind === 'inner' ? vec3.negate(outerRadial) : outerRadial;
    const halfAngle = degToRad(angle / 2);
    const ray = vec3.addScaled(vec3.mulScalar(direction, Math.cos(halfAngle)), radial, Math.sin(halfAngle));
    return makeHandle(kind, ray, radial);
  }

  const axisEnd = vec3.addScaled(origin, direction, spotRange);
  const axis = projectSegment(apex, vec4.transformMat4([axisEnd[0], axisEnd[1], axisEnd[2], 1], viewProjection));
  const outer = ringPath(spotOuterAngle);
  const inner = spotInnerAngle > 0 && spotInnerAngle < spotOuterAngle ? ringPath(spotInnerAngle) : '';
  const handles = [
    angleHandle('inner', Math.min(spotInnerAngle, spotOuterAngle)),
    angleHandle('outer', spotOuterAngle),
    makeHandle('aim', direction),
  ].filter((handle): handle is SpotHandle => handle !== undefined);
  if (outer || inner || axis || handles.length) return { outer, inner, axis, handles };
}
