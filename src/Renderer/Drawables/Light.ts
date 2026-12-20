import type { Authored } from '../../Animation/Bindings';
import type { Vec4 } from 'wgpu-matrix';
import { vec4 } from 'wgpu-matrix';
import { Photometry } from '../Photometry';
import Component from './Component';
import type LightRuntime from '../LightRuntime';
import type { LightInterface, LightPropsInterface } from '../Types';
import { ComponentType } from '../Types';

// Read untracked channels from live state even while playback is paused.
// The sample and its color storage are reused across frames.
class LightSample implements LightPropsInterface {
  colorMask = 7;
  private readonly rgba = [0, 0, 0, 1];

  constructor(private readonly live: LightRuntime, public values: Authored) {}

  get lightingMode() { return this.live.lightingMode; }
  get luminousFlux() { return this.values.luminousFlux?.[0] ?? this.live.luminousFlux; }
  get illuminance() { return this.values.illuminance?.[0] ?? this.live.illuminance; }
  get sourceRadius() { return this.values.sourceRadius?.[0] ?? this.live.sourceRadius; }
  get useTemperature() { return this.live.useTemperature; }
  get temperatureK() { return this.values.temperatureK?.[0] ?? this.live.temperatureK; }
  get lightType() { return this.live.lightType; }
  get castShadows() { return this.live.castShadows; }
  get pointCastShadows() { return this.live.pointCastShadows; }
  get pointShadowDistance() { return this.live.pointShadowDistance; }
  get spotCastShadows() { return this.live.spotCastShadows; }
  get spotRange() { return this.values.spotRange?.[0] ?? this.live.spotRange; }
  get spotOuterAngle() { return this.values.spotOuterAngle?.[0] ?? this.live.spotOuterAngle; }
  get spotInnerAngle() {
    return Math.min(this.spotOuterAngle, this.values.spotInnerAngle?.[0] ?? this.live.spotInnerAngle);
  }
  get constant() { return this.values.constant?.[0] ?? this.live.constant; }
  get linear() { return this.values.linear?.[0] ?? this.live.linear; }
  get quadratic() { return this.values.quadratic?.[0] ?? this.live.quadratic; }

  get color() {
    const { intensity, color } = this.values;
    const base = this.live.colorChannels;
    const scale = intensity?.[0] ?? 1;
    for (let i = 0; i < 3; i++) {
      const sampled = color && (this.colorMask & (1 << i)) ? color[i] : undefined;
      this.rgba[i] = (sampled ?? base[i]) * scale;
    }
    this.rgba[3] = base[3];
    return this.rgba;
  }
}

class Light extends Component implements LightInterface {
  private sample?: LightSample;
  props: LightPropsInterface;
  enabled = true;

  setPreview(values?: Authored, colorMask = 7) {
    this.enabled = values?.lightEnabled?.[0] !== 0;
    if (!values) {
      this.props = this.runtime;
      return;
    }
    if (this.sample) this.sample.values = values;
    else this.sample = new LightSample(this.runtime, values);
    this.sample.colorMask = colorMask;
    this.props = this.sample;
  }

  constructor(readonly runtime: LightRuntime) {
    super(ComponentType.Light);
    this.props = runtime;
  }

  private readonly photometry = new Photometry();

  get renderColor() { return this.lighting.color; }

  get lighting() {
    const rgba = this.props === this.runtime ? this.runtime.colorChannels : this.props.color;
    return this.photometry.update(this.props, rgba);
  }

  get worldPosition(): Vec4 {
    if (this.renderNode) {
      return vec4.transformMat4(vec4.create(0, 0, 0, 1), this.renderNode.transform);
    }

    return vec4.create(0, 0, 0, 1);
  }

  get directionToLight(): Vec4 {
    // Rays travel along local -Z, so the lighting shader uses +Z toward the source.
    const direction = vec4.create(0, 0, 1, 0);
    return this.renderNode ? vec4.transformMat4(direction, this.renderNode.transform) : direction;
  }

  computeCentroid(): Vec4 {
    return vec4.create(0, 0, 0, 1);
  }
}

export default Light;
