import type { ShapeDescriptor} from '../Types';
import { SHAPE_DEFAULTS, ShapeType } from '../Types';
import Cone from './Cone';
import type { Vec4 } from 'wgpu-matrix';
import { vec4 } from 'wgpu-matrix';
import Sphere from './Sphere';
import PSModule from '../../Properties/PSModule';
import { removeUndefinedKeys } from '../../Properties/Types';
import { PSShapeType } from '../../Properties/Property';

class Shape extends PSModule {
  type: PSShapeType;

  cone: Cone;

  sphere: Sphere;

  hemisphere: Sphere;

  constructor(
    descriptor?: ShapeDescriptor,
    onChange?: () => void,
  ) {
    super(descriptor?.enabled, SHAPE_DEFAULTS.enabled, onChange);

    this.type = new PSShapeType(
      descriptor?.type, SHAPE_DEFAULTS.type, onChange,
    )

    this.cone = new Cone(descriptor?.cone, onChange);
    this.sphere = new Sphere(false, descriptor?.sphere, onChange);
    this.hemisphere = new Sphere(true, descriptor?.hemisphere, onChange);
  }

  update(descriptor?: ShapeDescriptor, override = false) {
    if (!descriptor) {
      return;
    }

    this.enabled.applyModifications(descriptor.enabled, override);
    this.type.applyModifications(descriptor.type, override);
    this.cone.angle.applyModifications(descriptor.cone?.angle, override);
    this.cone.originRadius.applyModifications(descriptor.cone?.originRadius, override);
    this.sphere.radius.applyModifications(descriptor.sphere?.radius, override);
    this.hemisphere.radius.applyModifications(descriptor.hemisphere?.radius, override);
  }

  toDescriptor(overridesOnly: boolean): ShapeDescriptor | undefined {
    const descriptor = {
      enabled: this.enabled.toDescriptor(overridesOnly),
      type: this.type.toDescriptor(overridesOnly),
      cone: this.cone.toDescriptor(overridesOnly),
      sphere: this.sphere.toDescriptor(overridesOnly),
      hemisphere: this.hemisphere.toDescriptor(overridesOnly),
    }

    return removeUndefinedKeys(descriptor)
  }

  getPositionAndDirection(random = Math.random): [Vec4, Vec4] {
    if (this.enabled.get()) {
      switch (this.type.get()) {
        case ShapeType.Box:
          // Uniform volume in emitter space, with the same forward axis as the cone.
          return [vec4.create(random() - 0.5, random() - 0.5, random() - 0.5, 1), vec4.create(0, 1, 0, 0)];

        case ShapeType.Sphere:
          return this.sphere.getPositionAndDirection(random);

        case ShapeType.Cone:
          return this.cone.getPositionAndDirection(random);

        case ShapeType.Hemisphere:
          return this.hemisphere.getPositionAndDirection(random);
      }
    }

    return [vec4.create(0, 0, 0, 1), vec4.create(0, 0, 0, 0)];
  }
}

export default Shape;
