import { vec4, type Vec4 } from 'wgpu-matrix';
import type { ParticleValues } from '../../Properties/Particles';
import { degToRad } from '../Math';
import { ShapeType } from './Types';

type ShapeSampler = (random: () => number, position: Vec4, direction: Vec4) => void;

// Both outputs belong to the particle. No temporary vectors or matrices.
export function prepareShape(shape: ParticleValues['shape']): ShapeSampler {
  if (!shape.enabled) return (_, position, direction) => {
    vec4.set(0, 0, 0, 1, position);
    vec4.set(0, 0, 0, 0, direction);
  };

  switch (shape.type) {
    case ShapeType.Box:
      return (random, position, direction) => {
        vec4.set(random() - 0.5, random() - 0.5, random() - 0.5, 1, position);
        vec4.set(0, 1, 0, 0, direction);
      };
    case ShapeType.Cone: {
      const radius = Math.fround(shape.cone.originRadius);
      const angle = degToRad(shape.cone.angle);
      const radial = Math.sin(angle);
      const vertical = Math.cos(angle);
      return (random, position, direction) => {
        const azimuth = degToRad(random() * 360);
        const x = Math.fround(Math.sin(azimuth));
        const z = Math.fround(Math.cos(azimuth));
        vec4.set(x * radius, 0, z * radius, 1, position);
        vec4.set(x * radial, vertical, z * radial, 0, direction);
        vec4.normalize(direction, direction);
      };
    }
    case ShapeType.Sphere:
    case ShapeType.Hemisphere: {
      const half = shape.type === ShapeType.Hemisphere;
      const radius = half ? shape.hemisphere.radius : shape.sphere.radius;
      return (random, position, direction) => {
        const theta = random() * 2 * Math.PI;
        const phi = Math.acos(2 * random() - 1);
        const ring = Math.sin(phi);
        const y = ring * Math.sin(theta);
        vec4.set(ring * Math.cos(theta) * radius, (half ? Math.abs(y) : y) * radius,
          Math.cos(phi) * radius, 1, position);
        vec4.set(position[0], position[1], position[2], 0, direction);
        vec4.normalize(direction, direction);
      };
    }
  }
}

export function prepareEmitter(values: ParticleValues, sampleShape = prepareShape(values.shape)) {
  return Object.freeze({
    durationMs: values.duration * 1000,
    startDelayMs: values.startDelay * 1000,
    loop: values.loop,
    maxPoints: values.maxPoints,
    space: values.space,
    sampleShape,
  });
}

export type EmitterSettings = ReturnType<typeof prepareEmitter>;
