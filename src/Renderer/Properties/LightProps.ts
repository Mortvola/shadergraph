import { makeObservable, observable, runInAction } from 'mobx';
import type { LightPropsDescriptor, LightPropsInterface, LightType } from '../Types';
import PropsBase from './PropsBase';
import { defaultPointShadowDistance, isPointShadowDistance } from '../PointShadowSettings';

export const LIGHT_DEFAULT_COLOR = [1, 1, 1, 1] as const;

export const LIGHT_DEFAULT_ATTENUATION = { constant: 1, linear: 0.09, quadratic: 0.032 } as const;

class LightProps extends PropsBase implements LightPropsInterface {
  lightType: LightType = 'point';

  castShadows = true;

  pointCastShadows = false;

  pointShadowDistance = defaultPointShadowDistance;

  color: number[] = [...LIGHT_DEFAULT_COLOR];

  constant: number = LIGHT_DEFAULT_ATTENUATION.constant;

  linear: number = LIGHT_DEFAULT_ATTENUATION.linear;

  quadratic: number = LIGHT_DEFAULT_ATTENUATION.quadratic;

  constructor(descriptor?: LightPropsDescriptor) {
    super()

    this.lightType = descriptor?.lightType ?? this.lightType;
    this.castShadows = descriptor?.castShadows ?? this.castShadows;
    this.pointCastShadows = descriptor?.pointCastShadows ?? this.pointCastShadows;
    if (isPointShadowDistance(descriptor?.pointShadowDistance)) {
      this.pointShadowDistance = descriptor.pointShadowDistance;
    }
    this.color = descriptor?.color ?? this.color;
    this.constant = descriptor?.constant ?? this.constant;
    this.linear = descriptor?.linear ?? this.linear;
    this.quadratic = descriptor?.quadratic ?? this.quadratic;

    makeObservable(this, {
      lightType: observable,
      castShadows: observable,
      pointCastShadows: observable,
      pointShadowDistance: observable,
      color: observable,
      constant: observable,
      linear: observable,
      quadratic: observable,
    })
  }

  onChange?: () => void;

  handleChange = () => {
    if (this.onChange) {
      this.onChange()
    }
  }

  applyModifications(descriptor: Partial<LightPropsDescriptor>, reset: boolean) {
    runInAction(() => {
      this.lightType = descriptor.lightType ?? (reset ? 'point' : this.lightType);
      this.castShadows = descriptor.castShadows ?? (reset ? true : this.castShadows);
      this.pointCastShadows = descriptor.pointCastShadows ?? (reset ? false : this.pointCastShadows);
      this.pointShadowDistance = isPointShadowDistance(descriptor.pointShadowDistance)
        ? descriptor.pointShadowDistance
        : reset ? defaultPointShadowDistance : this.pointShadowDistance;
      this.color = descriptor.color ?? (reset ? [...LIGHT_DEFAULT_COLOR] : this.color);
      this.constant = descriptor.constant ?? (reset ? LIGHT_DEFAULT_ATTENUATION.constant : this.constant);
      this.linear = descriptor.linear ?? (reset ? LIGHT_DEFAULT_ATTENUATION.linear : this.linear);
      this.quadratic = descriptor.quadratic ?? (reset ? LIGHT_DEFAULT_ATTENUATION.quadratic : this.quadratic);
    });
  }

  toDescriptor(): LightPropsDescriptor {
    return ({
      lightType: this.lightType,
      castShadows: this.castShadows,
      pointCastShadows: this.pointCastShadows,
      pointShadowDistance: this.pointShadowDistance,
      color: this.color,
      constant: this.constant,
      linear: this.linear,
      quadratic: this.quadratic,
    })
  }
}

export default LightProps;
