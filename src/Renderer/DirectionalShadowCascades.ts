import { mat4, vec3, vec4, type Mat4, type Vec3 } from 'wgpu-matrix';

export const shadowCascadeCount = 4;
export const shadowCascadeColors = [
  [0.94, 0.31, 0.27],
  [0.96, 0.71, 0.22],
  [0.24, 0.78, 0.48],
  [0.32, 0.53, 0.96],
] as const;
export const outsideShadowRangeColor = [0.38, 0.38, 0.38] as const;

export function fitDirectionalShadowCascades(
  projection: Mat4,
  cameraToWorld: Mat4,
  directionToLight: Vec3,
  near: number,
  far: number,
  resolution: number,
) {
  const splits = Array.from({ length: shadowCascadeCount + 1 }, (_, i) => {
    const fraction = i / shadowCascadeCount;
    const logarithmic = near * Math.pow(far / near, fraction);
    const uniform = near + (far - near) * fraction;
    return (logarithmic + uniform) / 2;
  });
  const blendStarts = splits.slice(1).map((end, i) => end - 0.1 * (end - splits[i]));

  const inverseProjection = mat4.inverse(projection);
  const unproject = (x: number, y: number, z: number) => {
    const point = vec4.transformMat4([x, y, z, 1], inverseProjection);
    return vec3.divScalar(point, point[3]);
  };
  const cornerRays = [-1, 1].flatMap((x) => [-1, 1].map((y) => {
    const origin = unproject(x, y, 0);
    return { origin, ray: vec3.subtract(unproject(x, y, 1), origin) };
  }));

  const direction = vec3.normalize(directionToLight);
  const up = Math.abs(direction[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  const lightView = mat4.lookAt(direction, [0, 0, 0], up);

  const matrices = blendStarts.map((_, i) => {
    const start = i === 0 ? splits[0] : blendStarts[i - 1];
    const corners = [start, splits[i + 1]].flatMap((depth) => cornerRays.map(({ origin, ray }) => {
      const t = (-depth - origin[2]) / ray[2];
      return vec3.transformMat4(vec3.addScaled(origin, ray, t), cameraToWorld);
    }));
    const center = vec3.divScalar(corners.reduce((sum, corner) => vec3.add(sum, corner), vec3.create()), corners.length);
    const radius = Math.max(...corners.map((corner) => vec3.distance(center, corner)));
    // A quantized sphere keeps the XY projection stable as the camera rotates.
    const extent = Math.ceil(radius * (1 + 2 / resolution) * 16) / 16;
    const texelSize = 2 * extent / resolution;
    const [x, y, z] = vec3.transformMat4(center, lightView);
    const snappedX = Math.round(x / texelSize) * texelSize;
    const snappedY = Math.round(y / texelSize) * texelSize;
    // Include casters upstream of the camera slice along the light direction.
    const lightProjection = mat4.ortho(
      snappedX - extent, snappedX + extent,
      snappedY - extent, snappedY + extent,
      -z - extent - far, -z + extent,
    );
    return mat4.multiply(lightProjection, lightView);
  });

  return { matrices, ends: splits.slice(1), blendStarts };
}
