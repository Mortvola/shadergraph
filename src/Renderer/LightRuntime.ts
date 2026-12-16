import type { LightPropsInterface, LightType } from './Types';

// One per placement. Rendering consumes these values directly each frame.
export default class LightRuntime implements LightPropsInterface {
  lightType!: LightType;
  castShadows!: boolean;
  pointCastShadows!: boolean;
  pointShadowDistance!: number;
  spotCastShadows!: boolean;
  spotRange!: number;
  spotInnerAngle!: number;
  spotOuterAngle!: number;
  constant!: number;
  linear!: number;
  quadratic!: number;
  private readonly rgba = [0, 0, 0, 1];

  constructor(source: LightPropsInterface) {
    this.reset(source);
  }

  get color() {
    return this.rgba;
  }

  set color(value: number[]) {
    this.rgba[0] = value[0];
    this.rgba[1] = value[1];
    this.rgba[2] = value[2];
    this.rgba[3] = value[3] ?? 1;
  }

  reset(source: LightPropsInterface) {
    this.lightType = source.lightType;
    this.castShadows = source.castShadows;
    this.pointCastShadows = source.pointCastShadows;
    this.pointShadowDistance = source.pointShadowDistance;
    this.spotCastShadows = source.spotCastShadows;
    this.spotRange = source.spotRange;
    this.spotInnerAngle = source.spotInnerAngle;
    this.spotOuterAngle = source.spotOuterAngle;
    this.color = source.color;
    this.constant = source.constant;
    this.linear = source.linear;
    this.quadratic = source.quadratic;
  }
}
