import type { Authored } from '../../Animation/Bindings';
import type { Vec4 } from 'wgpu-matrix';
import { vec4 } from 'wgpu-matrix';
import Component from './Component';
import type { LightInterface, LightPropsInterface } from '../Types';
import { ComponentType } from '../Types';

class Light extends Component implements LightInterface {
  private preview?: LightPropsInterface;
  enabled = true;

  get props() {
    return this.preview ?? this.source;
  }

  setPreview(values?: Authored) {
    this.enabled = values?.lightEnabled?.[0] !== 0;
    this.preview = undefined;
    if (!values) return;
    const source = this.source;
    const intensity = values.intensity?.[0] ?? 1;
    const color = source.color.map((v, i) => i < 3 ? (values.color?.[i] ?? v) * intensity : v);
    const outer = values.spotOuterAngle?.[0] ?? source.spotOuterAngle;
    this.preview = {
      ...source, color,
      spotRange: values.spotRange?.[0] ?? source.spotRange,
      spotOuterAngle: outer,
      spotInnerAngle: Math.min(outer, values.spotInnerAngle?.[0] ?? source.spotInnerAngle),
      constant: values.constant?.[0] ?? source.constant,
      linear: values.linear?.[0] ?? source.linear,
      quadratic: values.quadratic?.[0] ?? source.quadratic,
    };
  }

  constructor(private readonly source: LightPropsInterface) {
    super(ComponentType.Light)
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
