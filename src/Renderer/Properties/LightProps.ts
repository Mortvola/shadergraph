import { makeObservable, observable, runInAction } from 'mobx';
import type { LightPropsDescriptor, LightPropsInterface, LightType } from '../Types';
import PropsBase from './PropsBase';
import { defaultPointShadowDistance, isPointShadowDistance } from '../PointShadowSettings';

export const LIGHT_DEFAULT_COLOR = [1, 1, 1, 1] as const;

export const LIGHT_DEFAULT_ATTENUATION = { constant: 1, linear: 0.09, quadratic: 0.032 } as const;

export const SPOT_LIGHT_DEFAULTS = { spotRange: 10, spotInnerAngle: 30, spotOuterAngle: 60 };
export type SpotLightSetting = keyof typeof SPOT_LIGHT_DEFAULTS;

export const SPOT_MIN_RANGE = 0.1;
export const SPOT_MIN_OUTER_ANGLE = 1;
export const SPOT_MAX_ANGLE = 179;

export function isSpotLightSetting(property: SpotLightSetting, value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(Math.fround(value))) return false;
  if (property === 'spotRange') return value >= SPOT_MIN_RANGE;
  return value >= (property === 'spotInnerAngle' ? 0 : SPOT_MIN_OUTER_ANGLE) && value <= SPOT_MAX_ANGLE;
}

class LightProps extends PropsBase implements LightPropsInterface {
  lightType: LightType = 'point';

  castShadows = true;

  pointCastShadows = false;

  pointShadowDistance = defaultPointShadowDistance;

  spotCastShadows = false;

  spotRange = SPOT_LIGHT_DEFAULTS.spotRange;

  spotInnerAngle = SPOT_LIGHT_DEFAULTS.spotInnerAngle;

  spotOuterAngle = SPOT_LIGHT_DEFAULTS.spotOuterAngle;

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
    this.spotCastShadows = descriptor?.spotCastShadows ?? false;
    this.applySpotSettings(descriptor, false);
    this.color = descriptor?.color ?? this.color;
    this.constant = descriptor?.constant ?? this.constant;
    this.linear = descriptor?.linear ?? this.linear;
    this.quadratic = descriptor?.quadratic ?? this.quadratic;

    makeObservable(this, {
      lightType: observable,
      castShadows: observable,
      pointCastShadows: observable,
      pointShadowDistance: observable,
      spotCastShadows: observable,
      spotRange: observable,
      spotInnerAngle: observable,
      spotOuterAngle: observable,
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

  private applySpotSettings(descriptor: Partial<LightPropsDescriptor> | undefined, reset: boolean) {
    for (const property of ['spotRange', 'spotInnerAngle', 'spotOuterAngle'] as const) {
      const value = descriptor?.[property];
      if (isSpotLightSetting(property, value)) {
        this[property] = value;
      } else if (reset) {
        this[property] = SPOT_LIGHT_DEFAULTS[property];
      }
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
      this.spotCastShadows = descriptor.spotCastShadows ?? (reset ? false : this.spotCastShadows);
      this.applySpotSettings(descriptor, reset);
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
      ...(this.lightType === 'spot' || this.spotCastShadows ? { spotCastShadows: this.spotCastShadows } : {}),
      ...(this.lightType === 'spot' || this.spotRange !== SPOT_LIGHT_DEFAULTS.spotRange
        || this.spotInnerAngle !== SPOT_LIGHT_DEFAULTS.spotInnerAngle || this.spotOuterAngle !== SPOT_LIGHT_DEFAULTS.spotOuterAngle
        ? { spotRange: this.spotRange, spotInnerAngle: this.spotInnerAngle, spotOuterAngle: this.spotOuterAngle }
        : {}),
      color: this.color,
      constant: this.constant,
      linear: this.linear,
      quadratic: this.quadratic,
    })
  }
}

export default LightProps;
