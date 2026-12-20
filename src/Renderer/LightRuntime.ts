import type { LightPropsInterface, LightType } from './Types';
import { maxPhysicalTint } from './Photometry';
import { lightProperties } from '../Properties/Components';

// Resolve the scalar checks once. Reads and sampling only touch live storage.
const fields = lightProperties.fields;
const decodeType = fields.lightType.codec.decode;
const decodeFlag = fields.castShadows.codec.decode;
const decodeDistance = fields.pointShadowDistance.codec.decode;
const decodeRange = fields.spotRange.codec.decode;
const decodeInner = fields.spotInnerAngle.codec.decode;
const decodeOuter = fields.spotOuterAngle.codec.decode;

function channel(value: number) {
  if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value))) throw new RangeError('Invalid light value');
  return value;
}

function tint(value: number, physical: boolean) {
  if (physical && Math.abs(value) > maxPhysicalTint) throw new RangeError('Physical light tint out of range');
  return channel(value);
}

// Keep indexed writes compatible without putting accessor arrays in the renderer.
function colorView(rgba: number[], light: LightRuntime) {
  const view = new Array<number>(4);
  for (let i = 0; i < 4; i++) {
    Object.defineProperty(view, i, {
      enumerable: true,
      get: () => rgba[i],
      set: (value: number) => { rgba[i] = tint(value, i < 3 && light.lightingMode === 'Physical'); },
    });
  }
  Object.defineProperty(view, 'length', { writable: false });
  return Object.seal(view);
}

// One per placement. Rendering consumes these values directly each frame.
export default class LightRuntime implements LightPropsInterface {
  private mode!: LightPropsInterface['lightingMode'];
  get lightingMode() { return this.mode; }
  syncMode(value: LightPropsInterface['lightingMode']) { this.mode = fields.lightingMode.codec.decode(value); }

  private _luminousFlux!: number;
  get luminousFlux() { return this._luminousFlux; }
  set luminousFlux(value: number) { this._luminousFlux = fields.luminousFlux.codec.decode(value); }

  private _illuminance!: number;
  get illuminance() { return this._illuminance; }
  set illuminance(value: number) { this._illuminance = fields.illuminance.codec.decode(value); }

  private _sourceRadius!: number;
  get sourceRadius() { return this._sourceRadius; }
  set sourceRadius(value: number) { this._sourceRadius = fields.sourceRadius.codec.decode(value); }

  private _useTemperature!: boolean;
  get useTemperature() { return this._useTemperature; }
  set useTemperature(value: boolean) { this._useTemperature = fields.useTemperature.codec.decode(value); }

  private _temperatureK!: number;
  get temperatureK() { return this._temperatureK; }
  set temperatureK(value: number) { this._temperatureK = fields.temperatureK.codec.decode(value); }

  private type!: LightType;
  private shadows!: boolean;
  private pointShadows!: boolean;
  private distance!: number;
  private spotShadows!: boolean;
  private range!: number;
  private inner!: number;
  private outer!: number;
  private constantTerm!: number;
  private linearTerm!: number;
  private quadraticTerm!: number;
  private readonly rgba = [0, 0, 0, 1];
  private view?: number[];

  constructor(source: LightPropsInterface) {
    this.reset(source);
  }

  get lightType() { return this.type; }
  set lightType(value: LightType) { this.type = decodeType(value); }

  get castShadows() { return this.shadows; }
  set castShadows(value: boolean) { this.shadows = decodeFlag(value); }

  get pointCastShadows() { return this.pointShadows; }
  set pointCastShadows(value: boolean) { this.pointShadows = decodeFlag(value); }

  get pointShadowDistance() { return this.distance; }
  set pointShadowDistance(value: number) { this.distance = decodeDistance(value); }

  get spotCastShadows() { return this.spotShadows; }
  set spotCastShadows(value: boolean) { this.spotShadows = decodeFlag(value); }

  get spotRange() { return this.range; }
  set spotRange(value: number) { this.range = decodeRange(value); }

  get spotInnerAngle() { return this.inner; }
  set spotInnerAngle(value: number) { this.inner = decodeInner(value); }

  get spotOuterAngle() { return this.outer; }
  set spotOuterAngle(value: number) { this.outer = decodeOuter(value); }

  get constant() { return this.constantTerm; }
  set constant(value: number) { this.constantTerm = channel(value); }

  get linear() { return this.linearTerm; }
  set linear(value: number) { this.linearTerm = channel(value); }

  get quadratic() { return this.quadraticTerm; }
  set quadratic(value: number) { this.quadraticTerm = channel(value); }

  get colorChannels(): readonly number[] { return this.rgba; }

  get color() { return this.view ??= colorView(this.rgba, this); }

  set color(value: number[]) {
    if (!Array.isArray(value) || (value.length !== 3 && value.length !== 4)) {
      throw new TypeError('Expected RGB or RGBA');
    }
    const physical = this.mode === 'Physical';
    const red = tint(value[0], physical);
    const green = tint(value[1], physical);
    const blue = tint(value[2], physical);
    const alpha = value.length === 3 ? 1 : channel(value[3]);
    this.rgba[0] = red;
    this.rgba[1] = green;
    this.rgba[2] = blue;
    this.rgba[3] = alpha;
  }

  reset(source: LightPropsInterface) {
    this.syncMode(source.lightingMode);
    this.luminousFlux = source.luminousFlux;
    this.illuminance = source.illuminance;
    this.sourceRadius = source.sourceRadius;
    this.useTemperature = source.useTemperature;
    this.temperatureK = source.temperatureK;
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
