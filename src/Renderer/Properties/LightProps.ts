import { makeObservable, observable, runInAction } from 'mobx';
import type { LightPropsDescriptor, LightPropsInterface, LightType } from '../Types';
import LightRuntime from '../LightRuntime';
import PropsBase from './PropsBase';
import { defaultPointShadowDistance, isPointShadowDistance } from '../PointShadowSettings';
import { lightProperties } from '../../Properties/Components';

const fields = lightProperties.fields;
export const LIGHT_DEFAULT_COLOR = Object.freeze(fields.color.defaultValue);
export const LIGHT_DEFAULT_ATTENUATION = Object.freeze({
  constant: fields.constant.defaultValue, linear: fields.linear.defaultValue, quadratic: fields.quadratic.defaultValue,
});
export const SPOT_LIGHT_DEFAULTS = Object.freeze({
  spotRange: fields.spotRange.defaultValue,
  spotInnerAngle: fields.spotInnerAngle.defaultValue,
  spotOuterAngle: fields.spotOuterAngle.defaultValue,
});
export type SpotLightSetting = keyof typeof SPOT_LIGHT_DEFAULTS;

export const SPOT_MIN_RANGE = fields.spotRange.codec.min;
export const SPOT_MIN_OUTER_ANGLE = fields.spotOuterAngle.codec.min;
export const SPOT_MAX_ANGLE = fields.spotOuterAngle.codec.max;

export function isSpotLightSetting(property: SpotLightSetting, value: unknown): value is number {
  return fields[property].codec.accepts(value);
}

const physicalKeys = [
  'lightingMode', 'luminousFlux', 'illuminance', 'sourceRadius', 'useTemperature', 'temperatureK',
] as const;

class LightProps extends PropsBase implements LightPropsInterface {
  lightingMode: LightPropsInterface['lightingMode'] = fields.lightingMode.defaultValue;
  luminousFlux: LightPropsInterface['luminousFlux'] = fields.luminousFlux.defaultValue;
  illuminance: LightPropsInterface['illuminance'] = fields.illuminance.defaultValue;
  sourceRadius: LightPropsInterface['sourceRadius'] = fields.sourceRadius.defaultValue;
  useTemperature: LightPropsInterface['useTemperature'] = fields.useTemperature.defaultValue;
  temperatureK: LightPropsInterface['temperatureK'] = fields.temperatureK.defaultValue;

  lightType: LightType = fields.lightType.defaultValue;

  castShadows = fields.castShadows.defaultValue;

  pointCastShadows = fields.pointCastShadows.defaultValue;

  pointShadowDistance = defaultPointShadowDistance;

  spotCastShadows = fields.spotCastShadows.defaultValue;

  spotRange = SPOT_LIGHT_DEFAULTS.spotRange;

  spotInnerAngle = SPOT_LIGHT_DEFAULTS.spotInnerAngle;

  spotOuterAngle = SPOT_LIGHT_DEFAULTS.spotOuterAngle;

  color: number[] = [...LIGHT_DEFAULT_COLOR];

  constant: number = LIGHT_DEFAULT_ATTENUATION.constant;

  linear: number = LIGHT_DEFAULT_ATTENUATION.linear;

  quadratic: number = LIGHT_DEFAULT_ATTENUATION.quadratic;

  readonly runtime: LightRuntime;

  constructor(descriptor?: LightPropsDescriptor) {
    super()

    this.applyPhysical(descriptor, false);
    this.lightType = descriptor?.lightType ?? this.lightType;
    this.castShadows = descriptor?.castShadows ?? this.castShadows;
    this.pointCastShadows = descriptor?.pointCastShadows ?? this.pointCastShadows;
    if (isPointShadowDistance(descriptor?.pointShadowDistance)) {
      this.pointShadowDistance = descriptor.pointShadowDistance;
    }
    this.spotCastShadows = descriptor?.spotCastShadows ?? this.spotCastShadows;
    this.applySpotSettings(descriptor, false);
    this.color = descriptor?.color ?? this.color;
    this.constant = descriptor?.constant ?? this.constant;
    this.linear = descriptor?.linear ?? this.linear;
    this.quadratic = descriptor?.quadratic ?? this.quadratic;

    this.runtime = new LightRuntime(this);
    makeObservable(this, {
      lightingMode: observable,
      luminousFlux: observable,
      illuminance: observable,
      sourceRadius: observable,
      useTemperature: observable,
      temperatureK: observable,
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

  private applyPhysical(descriptor: Partial<LightPropsDescriptor> | undefined, reset: boolean) {
    if (!descriptor && !reset) return;
    const patch: Partial<LightPropsDescriptor> = {};
    for (const key of physicalKeys) {
      const value = descriptor?.[key];
      if (value !== undefined || reset) {
        Object.assign(patch, {
          [key]: value === undefined ? fields[key].defaultValue : fields[key].codec.decode(value),
        });
      }
    }
    Object.assign(this, patch);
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

  replace<K extends keyof LightPropsInterface>(key: K, value: LightPropsInterface[K]) {
    this.syncField(key, value);
    (this as LightPropsInterface)[key] = value;
  }

  private syncField<K extends keyof LightPropsInterface>(key: K, value: LightPropsInterface[K] = this[key]) {
    if (key === 'lightingMode') {
      this.runtime.syncMode(value as LightPropsInterface['lightingMode']);
      return;
    }
    const live: LightPropsInterface = this.runtime;
    live[key] = value;
  }

  applyModifications(descriptor: Partial<LightPropsDescriptor>, reset: boolean) {
    runInAction(() => {
      this.applyPhysical(descriptor, reset);
      this.lightType = descriptor.lightType ?? (reset ? fields.lightType.defaultValue : this.lightType);
      this.castShadows = descriptor.castShadows ?? (reset ? fields.castShadows.defaultValue : this.castShadows);
      this.pointCastShadows = descriptor.pointCastShadows
        ?? (reset ? fields.pointCastShadows.defaultValue : this.pointCastShadows);
      this.pointShadowDistance = isPointShadowDistance(descriptor.pointShadowDistance)
        ? descriptor.pointShadowDistance
        : reset ? defaultPointShadowDistance : this.pointShadowDistance;
      this.spotCastShadows = descriptor.spotCastShadows
        ?? (reset ? fields.spotCastShadows.defaultValue : this.spotCastShadows);
      this.applySpotSettings(descriptor, reset);
      this.color = descriptor.color ?? (reset ? [...LIGHT_DEFAULT_COLOR] : this.color);
      this.constant = descriptor.constant ?? (reset ? LIGHT_DEFAULT_ATTENUATION.constant : this.constant);
      this.linear = descriptor.linear ?? (reset ? LIGHT_DEFAULT_ATTENUATION.linear : this.linear);
      this.quadratic = descriptor.quadratic ?? (reset ? LIGHT_DEFAULT_ATTENUATION.quadratic : this.quadratic);
      if (reset) this.runtime.reset(this);
      else {
        for (const key of Object.keys(descriptor) as (keyof LightPropsInterface)[]) {
          if (Object.hasOwn(fields, key)) this.syncField(key);
        }
      }
    });
  }

  toDescriptor(): LightPropsDescriptor {
    return ({
      ...Object.fromEntries(physicalKeys.filter(k => this[k] !== fields[k].defaultValue).map(k => [k, this[k]])),
      lightType: this.lightType,
      castShadows: this.castShadows,
      pointCastShadows: this.pointCastShadows,
      pointShadowDistance: this.pointShadowDistance,
      ...(this.lightType === 'spot' || this.spotCastShadows ? { spotCastShadows: this.spotCastShadows } : {}),
      ...(this.lightType === 'spot' || this.spotRange !== SPOT_LIGHT_DEFAULTS.spotRange
        || this.spotInnerAngle !== SPOT_LIGHT_DEFAULTS.spotInnerAngle
        || this.spotOuterAngle !== SPOT_LIGHT_DEFAULTS.spotOuterAngle
        ? { spotRange: this.spotRange, spotInnerAngle: this.spotInnerAngle, spotOuterAngle: this.spotOuterAngle }
        : {}),
      color: [...this.color],
      constant: this.constant,
      linear: this.linear,
      quadratic: this.quadratic,
    })
  }
}

export default LightProps;
