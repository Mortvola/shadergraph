import { comparer, runInAction } from 'mobx';
import { ComponentType } from '../../Renderer/Types';
import type PropertyBase from '../../Renderer/Properties/PropertyBase';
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

export const particleFields = {
  lifetime: inspectorField(particle, 'lifetime', { label: 'Lifetime' }, p => descriptor(p.lifetime)),
  startSpeed: inspectorField(particle, 'startSpeed', { label: 'Start Speed' }, p => descriptor(p.startSpeed)),
  gravityModifier: inspectorField(particle, 'gravityModifier', { label: 'Gravity Modifier' },
    p => descriptor(p.gravityModifier)),
  speedModifier: inspectorField(particle, 'lifetimeVelocity.speedModifier', { label: 'Speed Modifier' },
    p => descriptor(p.lifetimeVelocity.speedModifier)),
  startSize: inspectorField(particle, 'startSize', { label: 'Start Size' }, p => descriptor(p.startSize)),
  startRotation: inspectorField(particle, 'startRotation', { label: 'Start Rotation' },
    p => descriptor(p.startRotation)),
  size: inspectorField(particle, 'lifetimeSize.size', { label: 'Size' }, p => descriptor(p.lifetimeSize.size)),
  angularVelocity: inspectorField(particle, 'lifetimeRotation.angularVelocity', { label: 'Angular Velocity' },
    p => descriptor(p.lifetimeRotation.angularVelocity)),
  startColor: inspectorField(particle, 'startColor', { label: 'Start Color' }, p => descriptor(p.startColor)),
  color: inspectorField(particle, 'lifetimeColor.color', { label: 'Color' }, p => descriptor(p.lifetimeColor.color)),
  bursts: inspectorField(particle, 'emissions.bursts', { label: 'Bursts' }, ({ emissions }) => ({
    field: {
      get: () => emissions.bursts.toDescriptor(false)!,
      get override() { return emissions.bursts.override; },
      replace: (rows, override) => emissions.replaceBursts(rows, override),
    },
  })),
};
