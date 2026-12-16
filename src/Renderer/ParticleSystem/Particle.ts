import type { Vec4 } from 'wgpu-matrix'
import type DrawableComponent from '../Drawables/DrawableComponent';
import { type RenderNodeInterface } from '../Types';

let id = 0;

class Particle {
  id: number;

  position: Vec4;

  velocity: Vec4;

  // Allocated only when a lifetime multiplier needs an unscaled velocity.
  baseVelocity?: Vec4;

  startTime: number;

  lastUpdateTime: number;

  lifetime: number;

  renderNode: RenderNodeInterface | null = null;

  drawable: DrawableComponent | null = null;

  readonly startSize: [number, number, number];

  readonly collisionRadius: number;

  rotation: [number, number, number];

  startColor: Vec4;

  constructor(
    position: Vec4,
    velocity: Vec4,
    startTime: number,
    lifetime: number,
    startSize: [number, number, number],
    startRotation: [number, number,  number],
    startColor: Vec4,
    readonly randomKey: number,
  ) {
    this.id = id;
    id += 1;

    this.position = position;
    this.velocity = velocity;
    this.startTime = startTime;
    this.lastUpdateTime = startTime;
    this.lifetime = lifetime;
    this.startSize = startSize;
    // Collision can be enabled after birth. Visual scaling never changes the bounds.
    this.collisionRadius = 0.5 * Math.max(Math.abs(startSize[0]), Math.abs(startSize[1]), Math.abs(startSize[2]));
    this.rotation = startRotation;
    this.startColor = startColor;
  }
}

export default Particle;
