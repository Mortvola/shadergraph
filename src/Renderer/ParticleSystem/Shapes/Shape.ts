import type { ShapeDescriptor} from '../Types';
import { SHAPE_DEFAULTS } from '../Types';
import Cone from './Cone';
import Sphere from './Sphere';
import PSModule from '../../Properties/PSModule';
import { removeUndefinedKeys } from '../../Properties/Types';
import { PSShapeType } from '../../Properties/Property';

class Shape extends PSModule {
  type: PSShapeType;

  cone: Cone;

  sphere: Sphere;

  hemisphere: Sphere;

  constructor(descriptor?: ShapeDescriptor) {
    super(descriptor?.enabled, SHAPE_DEFAULTS.enabled);

    this.type = new PSShapeType(descriptor?.type, SHAPE_DEFAULTS.type)

    this.cone = new Cone(descriptor?.cone);
    this.sphere = new Sphere(false, descriptor?.sphere);
    this.hemisphere = new Sphere(true, descriptor?.hemisphere);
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
}

export default Shape;
