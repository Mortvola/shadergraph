import type { EmitterSettings } from './Emitter';
import type ParticleRuntime from './ParticleRuntime';
import type { Authored } from '../../Animation/Bindings';
import { mat4, vec4 } from 'wgpu-matrix'
import { ComponentType, type ParticleSystemInterface } from '../Types';
import { degToRad, gravity } from '../Math';
import Particle from './Particle';
import ParticleResources, { type ParticleBatch } from './ParticleResources';
import ParticleOrientation from './ParticleOrientation';
import RenderNode from '../Drawables/SceneNodes/RenderNode';
import Component from '../Drawables/Component';
import { burstValidators, RenderMode, SpaceType } from './Types';
import type { ParticleView } from '../RenderView';

// Bound catch-up work for very dense schedules after a long frame.
const maxCatchUpSteps = 100_000;

// Each vector reserves three consecutive lanes, even in shared-axis mode.
const lane = { gravity: 0, speed: 1, rotation: 2, color: 5, size: 6 };

class ParticleSystem extends Component implements ParticleSystemInterface {
  private overlay?: Authored;
  private resources?: ParticleResources;
  private orientation?: ParticleOrientation;
  private presented?: ParticleBatch;
  private lastMode = RenderMode.Billboard;
  private presentationId = 0;
  // Synchronous sampling only. Particle-owned birth values never alias these buffers.
  private readonly vector: [number, number, number] = [0, 0, 0];
  private readonly tint = [1, 1, 1, 1];

  get preview() {
    return this.overlay;
  }

  set preview(values: Authored | undefined) {
    // Samples mask live values. Releasing the track must not reset the emitter.
    if (!values?.emissionRate && this.overlay?.emissionRate) this.emissionFraction = 0;
    this.overlay = values;
  }

  private random = Math.random;
  private fixed = false;

  private seed = Math.random() * 0x100000000 >>> 0;
  private births = 0;
  private sampleKey = 0;

  // Hash a stable particle/field/axis key. Synchronous samplers can revisit
  // any age without allocating a closure or advancing the birth RNG.
  private readonly nextFactor = () => {
    let x = this.sampleKey++;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return ((x ^ (x >>> 16)) >>> 0) / 0x100000000;
  };

  private factors(particle: Particle, field: number) {
    this.sampleKey = particle.randomKey + field;
    return this.nextFactor;
  }

  resetSimulation(random: (() => number) & { seed?: number } = Math.random) {
    this.clearSimulation();
    this.random = random;
    this.fixed = random !== Math.random;
    this.seed = random.seed ?? (this.fixed ? 0 : Math.random() * 0x100000000 >>> 0);
    this.emissionFraction = 0;
  }

  private particles: Map<number, Particle> = new Map();

  private initializationTime: number | null = null;

  private simulationSpace?: SpaceType;

  private startTime = 0;

  private lastTime = 0;

  private emissionFraction = 0;

  private rootNode = new RenderNode(true);

  constructor(readonly runtime: ParticleRuntime) {
    super(ComponentType.ParticleSystem);
  }

  private collided(point: Particle, elapsedTime: number, modules: ParticleRuntime['modules']): boolean {
    const { position, velocity, collisionRadius: radius, baseVelocity } = point;
    if (velocity[1] >= 0 || elapsedTime <= 0) return false;

    // Resolve penetration immediately, without spending time moving back to contact.
    const hitTime = Math.max(0, (radius - position[1]) / velocity[1]);
    if (hitTime > elapsedTime) return false;

    vec4.addScaled(position, velocity, hitTime, position);
    position[1] = radius;
    const { bounce, velocityRetention: retain } = modules;
    velocity[1] *= -bounce;
    vec4.scale(velocity, retain, velocity);
    if (baseVelocity) {
      baseVelocity[1] *= -bounce;
      vec4.scale(baseVelocity, retain, baseVelocity);
    }
    vec4.addScaled(position, velocity, elapsedTime - hitTime, position);
    return true;
  }

  get needsPlayback() {
    if (!this.renderNode?.active || this.preview?.particleEnabled?.[0] === 0) return false;
    if (!this.runtime.emissionsEnabled) return this.particles.size > 0;
    const emitter = this.runtime.emitter;
    return this.initializationTime === null || emitter.loop || this.particles.size > 0
      || this.lastTime < this.startTime + emitter.durationMs;
  }

  public async update(time: number, _elapsedTime: number, camera: ParticleView): Promise<void> {
    if (this.simulate(time) && !this.fixed) await this.present(camera);
  }

  // The frame driver presents once after the final animation pose, including
  // frames that required several fixed simulation steps or none at all.
  simulate(time: number): boolean {
    if (!this.renderNode) return false;
    if (!this.renderNode.active || this.preview?.particleEnabled?.[0] === 0) {
      if (this.initializationTime !== null) this.detachEmitter();
      return false;
    }
    const emitter = this.runtime.emitter;
    const emitterDuration = emitter.durationMs;
    if (!Number.isFinite(emitterDuration) || emitterDuration <= 0) {
      throw new Error('Particle duration must be finite and positive')
    }

    if (this.rootNode.parentNode === null) {
      this.renderNode.sceneGraph?.addNode(this.rootNode)
    }

    // Positions use emitter-root coordinates. Velocities already use world space.
    const previousRoot = this.simulationSpace !== emitter.space && this.particles.size
      ? mat4.clone(this.rootNode.transform) : undefined;
    if (emitter.space === SpaceType.Local) {
      const world = this.renderNode.transform;
      this.rootNode.setPosition(world[12], world[13], world[14]);
    } else {
      this.rootNode.setPosition(0, 0, 0);
    }

    this.rootNode.computeTransform(this.rootNode.parentNode?.transform)

    if (!this.rootNode.invertible) return false;
    if (previousRoot) {
      const convert = mat4.multiply(this.rootNode.inverseTransform, previousRoot, previousRoot);
      for (const particle of this.particles.values()) {
        vec4.transformMat4(particle.position, convert, particle.position);
      }
    }
    this.simulationSpace = emitter.space;

    if (this.initializationTime === null || this.lastTime > time) {
      this.emissionFraction = 0;
      this.births = 0;
      this.initializationTime = time;
      this.startTime = this.initializationTime + emitter.startDelayMs;
      this.lastTime = this.startTime - emitterDuration;

      this.removeParticles()
    }

    // Update existing particles
    for (const [, particle] of this.particles) {
      this.updateParticle(particle, time);
    }

    // Keep advancing lastTime while disabled so missed bursts and births aren't replayed.
    if (!this.runtime.emissionsEnabled) {
      this.emissionFraction = 0;
    } else if (
      time >= this.startTime
      && (
        emitter.loop
        || this.lastTime < this.startTime + emitterDuration
      )
    ) {
      this.emit(time, emitter);
      this.burst(time, emitter);
    }
    this.lastTime = time;
    return true;
  }

  private burst(time: number, emitter: EmitterSettings) {
    const emitterDuration = emitter.durationMs;
    const bursts = this.runtime.samplers.bursts;
    if (!bursts.length || time <= this.lastTime) return;

    const maxParticles = emitter.maxPoints;
    if (this.particles.size >= maxParticles) return;
    const loop = emitter.loop;
    const firstPeriod = Math.max(0, Math.floor((this.lastTime - this.startTime) / emitterDuration));
    rows: for (const burst of bursts) {
      const { time: delay, interval, cycles, probability } = burst;
      if (!burstValidators.time(delay) || !burstValidators.interval(interval)
        || !burstValidators.cycles(cycles) || !burstValidators.probability(probability)
        || probability === 0 || delay * 1000 >= emitterDuration) continue;

      const spacing = interval * 1000;
      const cycleLimit = cycles || Infinity;
      let remaining = maxCatchUpSteps;
      let birthsLeft = maxCatchUpSteps;
      // Visit (lastTime, time]. A period owns its start and excludes its end.
      // Index from the first delayed burst to avoid drift and skipped final cycles.
      for (let period = firstPeriod; remaining > 0 && (loop || period === 0); period++) {
        if (!Number.isSafeInteger(period)) break;
        const start = this.startTime + period * emitterDuration;
        const first = start + delay * 1000;
        if (first > time) break;
        const end = this.startTime + (period + 1) * emitterDuration;
        if (end <= start) break;
        const firstCycle = Math.max(0, Math.floor((this.lastTime - first) / spacing));
        let previousBirth = -Infinity;
        for (let cycle = firstCycle; cycle < cycleLimit && remaining > 0; cycle++) {
          remaining--;
          const birth = cycle === 0 ? first : first + cycle * spacing;
          // Positive intervals can still round to the same timestamp.
          if (birth <= previousBirth || birth >= end || birth > time) break;
          previousBirth = birth;
          if (birth <= this.lastTime) continue;
          if (probability < 1 && this.random() >= probability) continue;

          const sample = burst.count((birth - start) / emitterDuration, this.random);
          const count = Math.min(Math.max(0, Math.round(sample)), maxParticles - this.particles.size, birthsLeft);
          for (let i = 0; i < count; i++) {
            this.emitOne(birth, time, emitter);
          }
          if (this.particles.size >= maxParticles) break rows;
          birthsLeft -= count;
          if (!birthsLeft) continue rows;
        }
      }
    }
  }

  private emit(time: number, emitter: EmitterSettings) {
    const emitterDuration = emitter.durationMs;
    const sampled = this.overlay?.emissionRate?.[0];
    const rate = sampled ?? this.runtime.emissionRate;
    if (sampled !== undefined || this.runtime.variableRate) {
      // Integrate the current rate over this interval. Changing the rate must
      // not retroactively reschedule emissions from the start of the loop.
      const start = Math.max(this.lastTime, this.startTime);
      const end = emitter.loop ? time : Math.min(time, this.startTime + emitterDuration);
      const elapsed = Math.max(0, end - start) / 1000;
      const total = this.emissionFraction + elapsed * rate;
      this.emissionFraction = Number.isFinite(total) ? total % 1 : 0;
      const initial = this.lastTime < this.startTime && rate > 0 ? 1 : 0;
      const count = Math.min(emitter.maxPoints - this.particles.size, Math.floor(total) + initial, maxCatchUpSteps);
      let previous = this.lastTime;
      for (let i = 0; i < count; i++) {
        const birth = i < initial ? start : end - (count - i - 1 + this.emissionFraction) * 1000 / rate;
        if (birth <= previous) break;
        previous = birth;
        this.emitOne(birth, time, emitter);
      }
      return;
    }

    this.emissionFraction = 0;

    if (rate <= 0 || this.particles.size >= emitter.maxPoints) return;

    // Index from the start to avoid accumulating rounding errors. At extreme
    // rates neither the index nor the timestamp is guaranteed to advance.
    const spacing = 1000 / rate;
    const first = this.lastTime < this.startTime ? 0 : Math.floor((this.lastTime - this.startTime) / spacing) + 1;
    const end = emitter.loop ? Infinity : this.startTime + emitterDuration;
    let previous = -Infinity;
    for (let step = 0; step < maxCatchUpSteps && this.particles.size < emitter.maxPoints; step++) {
      const index = first + step;
      if (!Number.isSafeInteger(index)) break;
      const birth = index === 0 ? this.startTime : this.startTime + index * spacing;
      if (birth <= previous || birth > time || birth >= end) break;
      previous = birth;
      if (birth > this.lastTime) this.emitOne(birth, time, emitter);
    }
  }

  private emitOne(particleStartTime: number, time: number, emitter: EmitterSettings) {
    const emitterDuration = emitter.durationMs;
    const elapsedSinceParticleStart = particleStartTime - this.startTime;

    const renderNode = this.renderNode;
    if (!renderNode) {
      return;
    }

    const durationT = (elapsedSinceParticleStart % emitterDuration) / emitterDuration;

    const samples = this.runtime.samplers;
    const particleLifetime = this.preview?.lifetime?.[0]
      ?? samples.lifetime(durationT, this.random);

    // Make sure that the particle will still exist at the end of this time slice...
    if (particleLifetime > 0 && particleStartTime + particleLifetime * 1000 >= time) {
      const startSpeed = this.preview?.startSpeed?.[0] ?? samples.startSpeed(durationT, this.random);
      const startSize: [number, number, number] = [0, 0, 0];
      const startRotation: [number, number, number] = [0, 0, 0];
      const startColor = vec4.create();
      samples.startSize(durationT, this.random, startSize);
      samples.startRotation(durationT, this.random, startRotation);
      samples.startColor(durationT, this.random, startColor);
      const position = vec4.create();
      const velocity = vec4.create();
      emitter.sampleShape(this.random, position, velocity);
      vec4.scale(velocity, startSpeed, velocity);

      const particle = new Particle(
        position,
        velocity,
        particleStartTime,
        particleLifetime,
        startSize,
        startRotation,
        startColor,
        (Math.imul(this.seed, 0x9e3779b1) + 16 * this.births++) >>> 0,
      )

      if (emitter.space === SpaceType.World) {
        // Transform the position to world space.
        vec4.transformMat4(particle.position, renderNode.transform, particle.position)
      }

      // Convert velocity to world space
      vec4.transformMat4(particle.velocity, renderNode.transform, particle.velocity)

      this.particles.set(particle.id, particle)

      this.updateParticle(particle, time);
    }
  }

  private updateParticle(particle: Particle, time: number) {
    const lifetimeT = (time - particle.startTime) / (particle.lifetime * 1000);

    if (lifetimeT > 1.0 || lifetimeT < 0.0) {
      // Particle's lifetime has expired. Remove the scene node from the graph
      // and delete the particle.
      if (particle.renderNode) {
        particle.renderNode.detachSelf();
        particle.renderNode = null;
      }

      this.particles.delete(particle.id)
    }
    else {
      const elapsedSeconds = (time - particle.lastUpdateTime) / 1000.0;

      const samples = this.runtime.samplers;
      const modules = this.runtime.modules;
      if (modules.rotationEnabled) {
        const angularVelocity = this.vector;
        samples.angularVelocity(lifetimeT, this.factors(particle, lane.rotation), angularVelocity);
        particle.rotation[0] += angularVelocity[0] * elapsedSeconds
        particle.rotation[1] += angularVelocity[1] * elapsedSeconds
        particle.rotation[2] += angularVelocity[2] * elapsedSeconds
      }

      const gravityModifier = this.preview?.gravityModifier?.[0]
        ?? samples.gravityModifier(lifetimeT, this.factors(particle, lane.gravity));

      // Transform the position into world space to allow for gravity effect
      // and collision detection.
      // Note that velocity is already in world space
      vec4.transformMat4(particle.position, this.rootNode.transform, particle.position)

      // Speed scales motion at the current age. Keep the physical velocity
      // through zero speed and apply gravity and impacts to it only once.
      if (modules.velocityEnabled && !particle.baseVelocity) particle.baseVelocity = particle.velocity.slice();
      const physical = particle.baseVelocity ?? particle.velocity;
      physical[1] += gravityModifier * gravity * elapsedSeconds;
      if (modules.velocityEnabled) {
        const speed = samples.speedModifier(lifetimeT, this.factors(particle, lane.speed));
        vec4.scale(physical, speed, particle.velocity);
      } else if (particle.baseVelocity) {
        vec4.copy(physical, particle.velocity);
        particle.baseVelocity = undefined;
      }

      if (!modules.collisionEnabled || !this.collided(particle, elapsedSeconds, modules)) {
        vec4.addScaled(particle.position, particle.velocity, elapsedSeconds, particle.position);
      }

      // Transform position back into local space.
      vec4.transformMat4(particle.position, this.rootNode.inverseTransform, particle.position)


      particle.lastUpdateTime = time;
    }
  }

  // Rebuild billboard matrices after the final scene pose, including paused
  // camera movement. Rendering must never consume simulation randomness.
  async present(camera: ParticleView) {
    const pass = ++this.presentationId;
    if (!this.renderNode || !this.particles.size || !this.rootNode.invertible) return;
    const assets = this.runtime.assets;
    if (!this.runtime.renderer.enabled || assets.geometry === undefined) {
      this.resources?.cancel();
      // Scene traversal skips the whole branch. Keep nodes and components paired.
      this.rootNode.enabled = false;
      return;
    }

    const resources = this.resources ??= new ParticleResources(this.runtime);
    const pending = resources.prepare();
    if (pending) await pending;
    const batch = resources.active;
    const renderer = this.runtime.renderer;
    if (!batch || pass !== this.presentationId || !this.renderNode || !renderer.enabled
      || assets !== this.runtime.assets) return;

    const orientation = this.orientation ??= new ParticleOrientation();
    // Keep the previous geometry's orientation while its replacement loads.
    this.rootNode.enabled = true;
    if (batch.assets.geometry === assets.geometry) this.lastMode = renderer.mode;
    orientation.prepare(this.lastMode, renderer.renderAlignment, this.renderNode.transform, camera);
    const replace = this.presented !== batch;
    // A pending replacement can share the old shader but has independent values.
    const material = batch.assets.materialId === assets.materialId ? this.runtime.material : undefined;
    const modules = this.runtime.modules;
    const samples = this.runtime.samplers;
    const parent = this.rootNode.transform;
    for (const particle of this.particles.values()) {
      const lifetimeT = (particle.lastUpdateTime - particle.startTime) / (particle.lifetime * 1000);
      const node = particle.renderNode ??= new RenderNode(true);
      if (replace || !particle.drawable) {
        if (particle.drawable) node.removeComponent(particle.drawable);
        particle.drawable = batch.create();
        particle.drawable.emitter = this;
        node.addComponent(particle.drawable);
      }

      particle.drawable.materialRuntime = material;
      const lifetimeColor = this.tint;
      if (modules.colorEnabled) {
        samples.color(lifetimeT, this.factors(particle, lane.color), lifetimeColor);
      } else {
        lifetimeColor.fill(1);
      }

      particle.drawable.color[0] = lifetimeColor[0] * particle.startColor[0];
      particle.drawable.color[1] = lifetimeColor[1] * particle.startColor[1];
      particle.drawable.color[2] = lifetimeColor[2] * particle.startColor[2];
      particle.drawable.color[3] = lifetimeColor[3] * particle.startColor[3];

      if (!node.parentNode) this.rootNode.addNode(node);
      node.beginBillboard(parent, particle.position);
      const world = node.transform;
      orientation.apply(world, particle.velocity);
      const rotate = particle.rotation;

      mat4.rotateX(world, degToRad(rotate[0]), world);
      mat4.rotateY(world, degToRad(rotate[1]), world);
      mat4.rotateZ(world, degToRad(rotate[2]), world);

      // Scale using starting and lifetime size.
      let scale = particle.startSize;
      if (modules.sizeEnabled) {
        scale = this.vector;
        samples.size(lifetimeT, this.factors(particle, lane.size), scale);
        scale[0] *= particle.startSize[0];
        scale[1] *= particle.startSize[1];
        scale[2] *= particle.startSize[2];
      }

      mat4.scale(world, scale, world);
      node.finishTransform();
    }
    if (replace) resources.presented(batch);
    this.presented = batch;
  }

  public detachEmitter(): void {
    this.presentationId++;
    this.resources?.cancel();
    this.clearSimulation();
    this.resources?.dispose();
    this.resources = undefined;
    this.presented = undefined;
    this.orientation = undefined;
  }

  // Seeking rebuilds particles, but the emitter still owns its loaded batch.
  private clearSimulation() {
    this.initializationTime = null;
    this.removeParticles();
    this.rootNode.detachSelf();
  }

  public removeParticles(): void {
    this.presentationId++;
    this.resources?.cancel();
    for (const [id, particle] of this.particles) {
      if (particle.renderNode) {
        particle.renderNode.detachSelf()
        particle.renderNode = null;
      }

      this.particles.delete(id)
    }
  }
}

export default ParticleSystem
