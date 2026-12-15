import type ParticleRuntime from './ParticleRuntime';
import type { Authored } from '../../Animation/Bindings';
import { mat4, vec3, vec4 } from 'wgpu-matrix'
import type {
  ParticleSystemInterface} from '../Types';
import {
  ComponentType,
} from '../Types';
import { degToRad, gravity, intersectionPlane } from '../Math';
import Particle from './Particle';
import RenderNode from '../Drawables/SceneNodes/RenderNode';
import Component from '../Drawables/Component';
import type { ParticleSystemPropsInterface } from './ParticleSystemPropsInterface';
import { burstValidators, RenderAlignment, RenderMode, SpaceType } from './Types';
import type Camera from '../Camera';

// Bound catch-up work for very dense schedules after a long frame.
const maxBurstStepsPerRow = 100_000;

class ParticleSystem extends Component implements ParticleSystemInterface {
  readonly runtime: ParticleRuntime;
  private overlay?: Authored;

  get preview() {
    return this.overlay;
  }

  set preview(values: Authored | undefined) {
    const rate = values?.emissionRate?.[0];
    if (rate !== undefined) this.runtime.emissionRate = rate;
    else if (this.overlay?.emissionRate !== undefined) this.resetRuntime();
    this.overlay = values;
  }

  resetRuntime() {
    this.runtime.reset(this.props.emissions.rate.get());
    this.emissionFraction = 0;
  }

  private random = Math.random;
  private fixed = false;

  resetSimulation(random = Math.random) {
    this.detachEmitter();
    this.random = random;
    this.fixed = random !== Math.random;
    this.emissionFraction = 0;
  }

  private props: ParticleSystemPropsInterface

  private particles: Map<number, Particle> = new Map();

  private initializationTime: number | null = null;

  private startTime = 0;

  private lastTime = 0;

  private emissionFraction = 0;

  private rootNode = new RenderNode();

  constructor(props: ParticleSystemPropsInterface) {
    super(ComponentType.ParticleSystem)

    this.props = props;
    this.runtime = props.emissions.runtime;
  }

  private collided(point: Particle, elapsedTime: number): boolean {
    if (this.props.collision.enabled.get()) {
      const planeNormal = vec4.create(0, 1, 0, 0);
      const planeOrigin = vec4.create(0, 0, 0, 1);

      // TODO: consider all start size axis
      const sphereRadius = point.startSize[0] / 2;

      // Are we traveling toward the plane or away?
      const d = vec4.dot(planeNormal, point.velocity);
      if (d <= 0) {
        // We are traveling toward the plane. Continue with collision detection.

        // Find the point on the sphere that will collide with the plane if
        // we travel far enough.
        const intersectionPointOnSphere = vec4.subtract(
          point.position,
          vec4.scale(
            planeNormal,
            sphereRadius,
          ),
        )

        // Find the point on the plane that we will collide with if we travel far enough.
        const intersectionPointOnPlane = intersectionPlane(
          planeOrigin, planeNormal, intersectionPointOnSphere, vec4.normalize(point.velocity),
        );

        if (intersectionPointOnPlane) {
          // Will we travel far enough to hit the plane?
          const distanceToCollision = vec3.distance(intersectionPointOnSphere, intersectionPointOnPlane)
          const distanceToDestination = vec3.length(vec4.scale(point.velocity, elapsedTime))

          // Compute the sphere origin to collision point distance for those cases where the sphere has already
          // partially embedded in the plane.
          const originToCollision = vec3.distance(point.position, intersectionPointOnPlane)

          if (distanceToCollision < distanceToDestination || originToCollision < sphereRadius) {
            // Yes, the sphere and plane will collide
            // if (false) {
            //   scene.removeNode(point.drawable);

            //   this.points = [
            //     ...this.points.slice(0, i),
            //     ...this.points.slice(i + 1),
            //   ]

            //   i -= 1

            //   continue
            // }

            // TODO: Improve calculation of point/time of collision and
            // movement along new vector with remaining time.

            // Compute the reflection vector and account for how much bounce.
            // The dot product is the magnitude of the velocity projected on to the plane normal
            // Subtracting a vector along the plane normal of that magnituted twice will give us the
            // reflection vector. Subtracting only once will give us a vector along the plane (no bounce).
            // Thus, the reason for scaling the vector by dot + dot * bounce factor.
            const dot = vec4.dot(point.velocity, planeNormal);
            vec4.subtract(
              point.velocity,
              vec4.scale(planeNormal, dot + dot * this.props.collision.bounce.get()),
              point.velocity,
            )

            // Allow the collision to dampen the velocity
            vec4.scale(point.velocity, 1 - this.props.collision.dampen.get(), point.velocity)

            // Move the sphere to the intersection point
            // offset by the radius of the sphere along the plane normal.
            vec4.add(
              intersectionPointOnPlane,
              vec4.scale(
                planeNormal,
                sphereRadius,
              ),
              point.position,
            )

            const percentRemaining = 1 - distanceToCollision / distanceToDestination;

            // Add remaing amount to travel
            vec4.addScaled(
              point.position,
              point.velocity,
              elapsedTime * percentRemaining,
              point.position,
            );

            return true;
          }
        }
      }
    }

    return false;
  }

  get needsPlayback() {
    if (!this.renderNode?.active || this.preview?.particleEnabled?.[0] === 0) return false;
    if (!this.runtime.emissionsEnabled) return this.particles.size > 0;
    return this.initializationTime === null || this.props.loop.get() || this.particles.size > 0
      || this.lastTime < this.startTime + this.props.duration.get() * 1000;
  }

  public async update(time: number, elapsedTime: number, camera: Camera): Promise<void> {
    if (this.renderNode && (!this.renderNode.active || this.preview?.particleEnabled?.[0] === 0)) {
      if (this.initializationTime !== null) {
        this.detachEmitter();
      }
      return;
    }
    if (this.renderNode) {
      const emitterDuration = this.props.duration.get() * 1000.0
      if (!Number.isFinite(emitterDuration) || emitterDuration <= 0) {
        throw new Error('Particle duration must be finite and positive')
      }

      if (this.rootNode.parentNode === null) {
        this.renderNode.sceneGraph?.addNode(this.rootNode)
      }

      // Make sure the root node has the correct translate value
      // based on rendering space.
      if (this.props.space.get() === SpaceType.Local) {
        vec3.set(
          this.renderNode.transform[3 * 4 + 0],
          this.renderNode.transform[3 * 4 + 1],
          this.renderNode.transform[3 * 4 + 2],
          this.rootNode.translate,
        )
      }
      else {
        vec3.set(0, 0, 0, this.rootNode.translate)
      }

      this.rootNode.computeTransform(this.rootNode.parentNode?.transform)

      if (this.initializationTime === null || this.lastTime > time) {
        this.emissionFraction = 0;
        this.initializationTime = time;
        this.startTime = this.initializationTime + this.props.startDelay.get() * 1000.0;
        this.lastTime = this.startTime - this.props.duration.get() * 1000;

        this.removeParticles()
      }

      // Update existing particles
      for (const [, particle] of this.particles) {
        await this.updateParticle(particle, time, camera);
      }

      // Keep advancing lastTime while disabled so missed bursts and births aren't replayed.
      if (!this.runtime.emissionsEnabled) {
        this.emissionFraction = 0;
      } else if (
        time >= this.startTime
        && (
          this.props.loop.get()
          || this.lastTime < this.startTime + emitterDuration
        )
      ) {
        await this.emit(time, emitterDuration, camera)
        try {
          await this.burst(time, emitterDuration, camera);
        } finally {
          // Burst particles have already been spawned, even if drawable setup failed.
          this.lastTime = time;
        }
      }

      this.lastTime = time;
    }
  }

  private async burst(time: number, emitterDuration: number, camera: Camera) {
    const bursts = this.props.emissions.bursts.get();
    if (!bursts.length || time <= this.lastTime) return;

    const maxParticles = this.props.maxPoints.get();
    if (this.particles.size >= maxParticles) return;
    const emissions: Promise<void>[] = [];
    const loop = this.props.loop.get();
    const firstPeriod = Math.max(0, Math.floor((this.lastTime - this.startTime) / emitterDuration));
    rows: for (const burst of bursts) {
      const { time: delay, interval, cycles, probability } = burst;
      if (!burstValidators.time(delay) || !burstValidators.interval(interval)
        || !burstValidators.cycles(cycles) || !burstValidators.probability(probability)
        || probability === 0 || delay * 1000 >= emitterDuration) continue;

      const spacing = interval * 1000;
      const cycleLimit = cycles || Infinity;
      let remaining = maxBurstStepsPerRow;
      // Visit (lastTime, time]. A period owns its start and excludes its end.
      // Index from the first delayed burst to avoid drift and skipped final cycles.
      for (let period = firstPeriod; remaining > 0 && (loop || period === 0); period++) {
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

          const count = Math.min(burst.count.getValue(0, this.random), maxParticles - this.particles.size);
          for (let i = 0; i < count; i++) {
            emissions.push(this.emitOne(birth, time, emitterDuration, camera));
          }
          // emitOne inserts live particles before awaiting drawable setup.
          if (this.particles.size >= maxParticles) break rows;
        }
      }
    }

    if (emissions.length > 0) {
      const results = await Promise.allSettled(emissions);
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) {
        throw failure.reason;
      }
    }
  }

  private async emit(time: number, emitterDuration: number, camera: Camera) {
    const rate = this.runtime.emissionRate;
    if (this.runtime.variableRate) {
      // Integrate the current rate over this interval. Changing the rate must
      // not retroactively reschedule emissions from the start of the loop.
      const start = Math.max(this.lastTime, this.startTime);
      const end = this.props.loop.get() ? time : Math.min(time, this.startTime + emitterDuration);
      const elapsed = Math.max(0, end - start) / 1000;
      const total = this.emissionFraction + elapsed * rate;
      this.emissionFraction = Number.isFinite(total) ? total % 1 : 0;
      const initial = this.lastTime < this.startTime && rate > 0 ? 1 : 0;
      const count = Math.min(this.props.maxPoints.get() - this.particles.size, Math.floor(total) + initial);
      for (let i = 0; i < count; i++) {
        const birth = i < initial ? start : end - (count - i - 1 + this.emissionFraction) * 1000 / rate;
        await this.emitOne(birth, time, emitterDuration, camera);
      }
      return;
    }

    this.emissionFraction = 0;

    if (rate > 0) {
      const maxParticles = this.props.maxPoints.get();
      const millisecondsPerEmission = 1000 / rate;

      let emitTime = Math.max((
        Math.floor((this.lastTime - this.startTime) / millisecondsPerEmission)
        + 1
      ) * millisecondsPerEmission + this.startTime, this.startTime)

      let endEmitTime = (
        Math.floor((time - this.startTime) / millisecondsPerEmission) + 1
      ) * millisecondsPerEmission + this.startTime

      // If we are not looping make sure the next emit time is
      // no greater than the start time plus the duration.
      if (!this.props.loop.get()) {
        endEmitTime = Math.min(endEmitTime, this.startTime + emitterDuration);
      }

      while (emitTime < endEmitTime) {
        if (this.particles.size < maxParticles) {
          await this.emitOne(emitTime, time, emitterDuration, camera)
        }

        emitTime += millisecondsPerEmission;
      }
    }
  }

  private async emitOne(particleStartTime: number, time: number, emitterDuration: number, camera: Camera) {
    const elapsedSinceParticleStart = particleStartTime - this.startTime;

    const renderNode = this.renderNode;
    if (!renderNode) {
      return;
    }

    const durationT = (elapsedSinceParticleStart % emitterDuration) / emitterDuration;

    const particleLifetime = this.preview?.lifetime?.[0]
      ?? this.props.lifetime.getValue(durationT / 1000.0, this.random);

    // Make sure that the particle will still exist at the end of this time slice...
    if (particleLifetime > 0 && particleStartTime + particleLifetime * 1000 >= time) {
      const startSpeed = this.preview?.startSpeed?.[0] ?? this.props.startSpeed.getValue(durationT, this.random);
      const startSize = this.props.startSize.getValue(durationT, this.random);
      const startRotation = this.props.startRotation.getValue(durationT, this.random)
      const startColor = vec4.create(...this.props.startColor.getColor(durationT, this.random));
      const [position, direction] = this.props.shape.getPositionAndDirection(this.random);

      const particle = new Particle(
        position,
        vec4.scale(direction, startSpeed),
        particleStartTime,
        particleLifetime,
        startSize,
        startRotation,
        startColor,
      )

      if (this.props.space.get() === SpaceType.World) {
        // Transform the position to world psace.
        vec4.transformMat4(particle.position, renderNode.transform, particle.position)
      }

      // Convert velocity to world space
      vec4.transformMat4(particle.velocity, renderNode.transform, particle.velocity)

      this.particles.set(particle.id, particle)

      // await this.renderParticle(particle, 0, camera);
      await this.updateParticle(particle, time, camera)
    }
  }

  private async updateParticle(particle: Particle, time: number, camera: Camera) {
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

      if (this.props.lifetimeRotation.enabled.get()) {
        const angularVelocity = this.props.lifetimeRotation.angularVelocity.getValue(lifetimeT, this.random)

        particle.rotation[0] += angularVelocity[0] * elapsedSeconds
        particle.rotation[1] += angularVelocity[1] * elapsedSeconds
        particle.rotation[2] += angularVelocity[2] * elapsedSeconds
      }

      const gravityModifier = this.preview?.gravityModifier?.[0]
        ?? this.props.gravityModifier.getValue(lifetimeT, this.random);
      const gravityVector = vec4.create(0, 1, 0, 0)

      // Transform the position into world space to allow for gravity effect
      // and collision detection.
      // Note that velocity is already in world space
      vec4.transformMat4(particle.position, this.rootNode.transform, particle.position)

      // Adjust velocity with gravity
      vec4.addScaled(
        particle.velocity,
        gravityVector,
        gravityModifier * gravity * elapsedSeconds,
        particle.velocity,
      )

      if (this.props.lifetimeVelocity.enabled.get()) {
        particle.velocity = vec4.scale(
          particle.velocity,
          this.props.lifetimeVelocity.speedModifier.getValue(lifetimeT, this.random),
        );
      }

      if (!this.collided(particle,  elapsedSeconds)) {
        // No collision occured
        // Find new position with current velocity
        vec4.addScaled(
          particle.position,
          particle.velocity,
          elapsedSeconds,
          particle.position,
        );
      }

      // Transform position back into local space.
      vec4.transformMat4(particle.position, this.rootNode.inverseTransform, particle.position)

      if (!this.fixed) await this.renderParticle(particle, lifetimeT, camera);

      particle.lastUpdateTime = time;
    }
  }

  // Rebuild billboard matrices after the final scene pose, including paused
  // camera movement. Rendering must never consume simulation randomness.
  async present(camera: Camera, random: () => number) {
    for (const particle of this.particles.values()) {
      const age = (particle.lastUpdateTime - particle.startTime) / (particle.lifetime * 1000);
      await this.renderParticle(particle, age, camera, random);
    }
  }

  private async renderParticle(particle: Particle, lifetimeT: number, camera: Camera, random = this.random) {
    if (this.props.renderer.enabled.get() && this.renderNode) {
      if (particle.renderNode === null) {
        particle.renderNode = new RenderNode();
      }

      if (particle.drawable === null) {
        const drawable = await this.props.renderer.createDrawableComponent();
        if (!drawable || !particle.renderNode || !this.renderNode) {
          return;
        }
        particle.drawable = drawable;
        particle.renderNode.addComponent(particle.drawable);
      }

      particle.drawable.emitter = this;
      particle.drawable.materialPose = this.preview;
      vec3.copy(particle.position, particle.renderNode.translate);

      let lifetimeColor = [1, 1, 1, 1];

      if (this.props.lifetimeColor.enabled.get()) {
        lifetimeColor = this.props.lifetimeColor.color.getColor(lifetimeT, random);
      }

      particle.drawable.color[0] = lifetimeColor[0] * particle.startColor[0];
      particle.drawable.color[1] = lifetimeColor[1] * particle.startColor[1];
      particle.drawable.color[2] = lifetimeColor[2] * particle.startColor[2];
      particle.drawable.color[3] = lifetimeColor[3] * particle.startColor[3];

      // If the particle's render node does not yet have a parent (its not attached to the scene graph)
      // then add it ot the particle system's root node and update the node's transforms.
      if (particle.renderNode.parentNode === null) {
        this.rootNode?.addNode(particle.renderNode);
      }
      particle.renderNode.computeTransform(this.rootNode.transform)

      const cameraPosition = vec4.create(
        camera.viewTransform[3 * 4 + 0],
        camera.viewTransform[3 * 4 + 1],
        camera.viewTransform[3 * 4 + 2],
        camera.viewTransform[3 * 4 + 3],
      )

      // Transform the position into world space to allow for gravity effect
      // and collision detection.
      //const position = vec4.transformMat4(particle.position, this.rootNode.transform)
      const position = vec4.create(
        particle.renderNode.transform[3 * 4 + 0],
        particle.renderNode.transform[3 * 4 + 1],
        particle.renderNode.transform[3 * 4 + 2],
        particle.renderNode.transform[3 * 4 + 3],
      )

      const transform = mat4.identity()

      if (this.props.renderer.renderAlignment.get() === RenderAlignment.View) {
        let lookAt = vec3.normalize(vec4.subtract(cameraPosition, position))

        switch (this.props.renderer.mode.get()) {
          case RenderMode.Billboard: {
            let up = vec3.create(0, 1, 0);
            let right = vec3.create(1, 0, 0)

            right = vec3.normalize(vec3.cross(up, lookAt));
            up = vec3.normalize(vec3.cross(lookAt, right));

            mat4.setAxis(transform, right, 0, transform)
            mat4.setAxis(transform, up, 1, transform)
            mat4.setAxis(transform, lookAt, 2, transform)

            break;
          }

          case RenderMode.StretchedBillboard: {
            const up = vec3.normalize(particle.velocity)
            const right = vec3.normalize(vec3.cross(up, lookAt));
            lookAt = vec3.normalize(vec3.cross(right, up));

            mat4.setAxis(transform, right, 0, transform)
            mat4.setAxis(transform, up, 1, transform)
            mat4.setAxis(transform, lookAt, 2, transform)

            mat4.scale(transform, vec3.create(1, vec3.length(particle.velocity), 1), transform)

            break;
          }

          case RenderMode.HorizontalBillboard: {
            const zAxis = vec3.create(0, 1, 0)

            const xAxis = vec3.normalize(vec3.cross(zAxis, lookAt));
            const yAxis = vec3.normalize(vec3.cross(xAxis, zAxis));

            mat4.setAxis(transform, xAxis, 0, transform)
            mat4.setAxis(transform, yAxis, 1, transform)
            mat4.setAxis(transform, zAxis, 2, transform)

            break;
          }

          case RenderMode.VerticalBillboard: {
            const yAxis = vec3.create(0, 1, 0);

            const xAxis = vec3.normalize(vec3.cross(yAxis, lookAt));
            const zAxis = vec3.normalize(vec3.cross(xAxis, yAxis));

            mat4.setAxis(transform, xAxis, 0, transform)
            mat4.setAxis(transform, yAxis, 1, transform)
            mat4.setAxis(transform, zAxis, 2, transform)

            break;
          }
        }
      }
      else if (this.props.renderer.renderAlignment.get() === RenderAlignment.Local) {
        const right = vec3.create(1, 0, 0)
        const up = vec3.create(0, 1, 0);
        const lookAt = vec3.create(0, 1, 0);

        mat4.getAxis(this.renderNode.transform, 0, right)
        mat4.getAxis(this.renderNode.transform, 1, up)
        mat4.getAxis(this.renderNode.transform, 2, lookAt)

        vec3.normalize(right, right)
        vec3.normalize(up, up)
        vec3.normalize(lookAt, lookAt)

        mat4.setAxis(transform, right, 0, transform)
        mat4.setAxis(transform, up, 1, transform)
        mat4.setAxis(transform, lookAt, 2, transform)
      }

      mat4.multiply(particle.renderNode.transform, transform, particle.renderNode.transform);

      // Rotate using starting and lifeimte rotation.
      const rotate = particle.rotation;

      mat4.rotateX(particle.renderNode.transform, degToRad(rotate[0]), particle.renderNode.transform)
      mat4.rotateY(particle.renderNode.transform, degToRad(rotate[1]), particle.renderNode.transform)
      mat4.rotateZ(particle.renderNode.transform, degToRad(rotate[2]), particle.renderNode.transform)

      // Scale using starting and lifetime size.
      const scale = particle.startSize.slice();

      if (this.props.lifetimeSize.enabled.get()) {
        const lifetimeSize = this.props.lifetimeSize.size.getValue(lifetimeT, random);

        scale[0] *= lifetimeSize[0]
        scale[1] *= lifetimeSize[1]
        scale[2] *= lifetimeSize[2]
      }

      mat4.scale(particle.renderNode.transform, scale, particle.renderNode.transform)
    }
    else if (particle.renderNode !== null) {
      particle.renderNode.detachSelf();
      particle.renderNode = null;
    }
  }

  public detachEmitter(): void {
    this.initializationTime = null;
    this.removeParticles();
    this.rootNode.detachSelf();
  }

  public removeParticles(): void {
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
