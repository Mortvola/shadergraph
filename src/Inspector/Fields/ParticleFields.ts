import { comparer, runInAction } from 'mobx';
import { ComponentType } from '../../Renderer/Types';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import type PSColor from '../../Renderer/Properties/PSColor';
import type PSValue from '../../Renderer/Properties/PSValue';
import type PSValue3D from '../../Renderer/Properties/PSValue3D';
import type PropertyBase from '../../Renderer/Properties/PropertyBase';
import { RenderMode, ShapeType } from '../../Renderer/ParticleSystem/Types';
import type { PSColorDescriptor, PSValue3DDescriptor, PSValueDescriptor } from '../../Renderer/ParticleSystem/Types';
import { inspectorField } from './Metadata';

const particle = ComponentType.ParticleSystem;

type Descriptor = PSValueDescriptor | PSValue3DDescriptor | PSColorDescriptor;

function descriptor<T extends Descriptor>(property: PropertyBase & {
  toDescriptor(overridesOnly: boolean): T | undefined;
  applyDescriptor(value: NoInfer<T>): void;
}) {
  const get = () => property.toDescriptor(false)!;
  return {
    field: {
      get,
      get override() { return property.override; },
      replace(value: T, override: boolean) {
        // Promoting a preview to a local override must keep the active curve
        // or gradient alive. Rebuilding it would detach the popup's selection.
        const same = comparer.structural(get(), value);
        if (same && property.override === override) return;
        property.disableReaction();
        try {
          runInAction(() => {
            if (!same) property.applyDescriptor(value);
            property.override = override;
          });
        } finally {
          property.enableReaction();
        }
      },
    },
  };
}

export const particleModules = {
  emissions: inspectorField(particle, 'emissions.enabled', { label: 'Emissions' },
    p => ({ field: p.emissions.enabled })),
  shape: inspectorField(particle, 'shape.enabled', { label: 'Shape' },
    p => ({ field: p.shape.enabled })),
  lifetimeSize: inspectorField(particle, 'lifetimeSize.enabled', { label: 'Size over lifetime' },
    p => ({ field: p.lifetimeSize.enabled })),
  lifetimeRotation: inspectorField(particle, 'lifetimeRotation.enabled', { label: 'Rotation over lifetime' },
    p => ({ field: p.lifetimeRotation.enabled })),
  lifetimeColor: inspectorField(particle, 'lifetimeColor.enabled', { label: 'Color over lifetime' },
    p => ({ field: p.lifetimeColor.enabled })),
  lifetimeVelocity: inspectorField(particle, 'lifetimeVelocity.enabled', { label: 'Velocity over lifetime' },
    p => ({ field: p.lifetimeVelocity.enabled })),
  collision: inspectorField(particle, 'collision.enabled', { label: 'Collision' },
    p => ({ field: p.collision.enabled })),
  renderer: inspectorField(particle, 'renderer.enabled', { label: 'Renderer' },
    p => ({ field: p.renderer.enabled })),
};

function scalarField(
  path: 'lifetime' | 'startSpeed' | 'gravityModifier' | 'lifetimeVelocity.speedModifier',
  label: string, source: (owner: ParticleSystemProps) => PSValue,
) {
  return { ...inspectorField(particle, path, { label }, owner => descriptor(source(owner))), source };
}

function vectorField(
  path: 'startSize' | 'startRotation' | 'lifetimeSize.size' | 'lifetimeRotation.angularVelocity',
  label: string, source: (owner: ParticleSystemProps) => PSValue3D,
) {
  return { ...inspectorField(particle, path, { label }, owner => descriptor(source(owner))), source };
}

function colorField(
  path: 'startColor' | 'lifetimeColor.color', label: string, source: (owner: ParticleSystemProps) => PSColor,
) {
  return { ...inspectorField(particle, path, { label }, owner => descriptor(source(owner))), source };
}

export const particleFields = {
  duration: inspectorField(particle, 'duration', { label: 'Duration', unit: 's' }, p => ({ field: p.duration })),
  startDelay: inspectorField(particle, 'startDelay', { label: 'Start Delay', unit: 's' },
    p => ({ field: p.startDelay })),
  loop: inspectorField(particle, 'loop', { label: 'Loop' }, p => ({ field: p.loop })),
  maxPoints: inspectorField(particle, 'maxPoints', { label: 'Max Particles' }, p => ({ field: p.maxPoints })),
  space: inspectorField(particle, 'space', { label: 'Space' }, p => ({ field: p.space })),
  rate: inspectorField(particle, 'emissions.rate', { label: 'Rate over time', unit: 'particles/s' },
    p => ({ field: p.emissions.rate })),
  bounce: inspectorField(particle, 'collision.bounce', { label: 'Bounce' }, p => ({ field: p.collision.bounce })),
  dampen: inspectorField(particle, 'collision.dampen', { label: 'Dampen' }, p => ({ field: p.collision.dampen })),
  shape: inspectorField(particle, 'shape.type', { label: 'Shape' }, p => ({ field: p.shape.type })),
  coneAngle: inspectorField(particle, 'shape.cone.angle', {
    label: 'Angle', visible: p => p.shape.type.get() === ShapeType.Cone,
  }, p => ({ field: p.shape.cone.angle })),
  coneRadius: inspectorField(particle, 'shape.cone.originRadius', {
    label: 'Radius', visible: p => p.shape.type.get() === ShapeType.Cone,
  }, p => ({ field: p.shape.cone.originRadius })),
  sphereRadius: inspectorField(particle, 'shape.sphere.radius', {
    label: 'Radius', visible: p => p.shape.type.get() === ShapeType.Sphere,
  }, p => ({ field: p.shape.sphere.radius })),
  hemisphereRadius: inspectorField(particle, 'shape.hemisphere.radius', {
    label: 'Radius', visible: p => p.shape.type.get() === ShapeType.Hemisphere,
  }, p => ({ field: p.shape.hemisphere.radius })),
  lifetime: scalarField('lifetime', 'Lifetime', p => p.lifetime),
  startSpeed: scalarField('startSpeed', 'Start Speed', p => p.startSpeed),
  gravityModifier: scalarField('gravityModifier', 'Gravity Modifier', p => p.gravityModifier),
  speedModifier: scalarField('lifetimeVelocity.speedModifier', 'Speed Modifier', p => p.lifetimeVelocity.speedModifier),
  startSize: vectorField('startSize', 'Start Size', p => p.startSize),
  startRotation: vectorField('startRotation', 'Start Rotation', p => p.startRotation),
  size: vectorField('lifetimeSize.size', 'Size', p => p.lifetimeSize.size),
  angularVelocity: vectorField('lifetimeRotation.angularVelocity', 'Angular Velocity',
    p => p.lifetimeRotation.angularVelocity),
  startColor: colorField('startColor', 'Start Color', p => p.startColor),
  color: colorField('lifetimeColor.color', 'Color', p => p.lifetimeColor.color),
  renderMode: inspectorField(particle, 'renderer.mode', { label: 'Render Mode' },
    p => ({ field: p.renderer.mode })),
  renderAlignment: inspectorField(particle, 'renderer.renderAlignment', { label: 'Render Alignment' },
    p => ({ field: p.renderer.renderAlignment })),
  meshId: inspectorField(particle, 'renderer.meshId', {
    label: 'Mesh', visible: p => p.renderer.mode.get() === RenderMode.Mesh,
  }, p => ({ field: p.renderer.meshId })),
  materialId: inspectorField(particle, 'renderer.materialId', { label: 'Material' },
    p => ({ field: p.renderer.materialId })),
  bursts: inspectorField(particle, 'emissions.bursts', { label: 'Bursts' }, ({ emissions }) => ({
    field: {
      get: () => emissions.bursts.toDescriptor(false)!,
      get override() { return emissions.bursts.override; },
      replace: (rows, override) => emissions.replaceBursts(rows, override),
    },
  })),
};
