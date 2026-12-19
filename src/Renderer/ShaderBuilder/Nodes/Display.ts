import { action, observable, reaction } from 'mobx';
import type { DataType, GraphNodeDescriptor } from '../GraphDescriptor';
import OperationNode from '../OperationNode';
import InputPort from '../Ports/InputPort';
import type GraphNotification from '../GraphNotification';
import { BlendMode, CullMode, type DisplaySettings, type LightingModel } from '../Types';

// Keep stable port identities for edges, defaults, history and serialization.
type DisplayPort = 'rgb' | 'a' | 'metallic' | 'roughness' | 'occlusion' | 'normal' | 'clearCoat' | 'coatRoughness';

class DisplayInput extends InputPort {
  constructor(private display: Display, name: DisplayPort) {
    super(display, name === 'rgb' ? 'vec4f' : name === 'normal' ? 'vec3f' : 'float', name);
  }

  override get active() {
    if (this.name === 'rgb') return true;
    return this.display.model === 'pbr' ? this.name !== 'a' : this.name === 'a';
  }

  override get label() {
    if (this.name === 'rgb') return this.display.model === 'pbr' ? 'Base Color' : 'Color';
    if (this.name === 'a') return 'Alpha';
    if (this.name === 'clearCoat') return 'Clear Coat';
    if (this.name === 'coatRoughness') return 'Coat Roughness';
    if (this.name === 'normal') return 'Normal';
    if (this.name === 'occlusion') return 'Occlusion';
    return this.name === 'metallic' ? 'Metallic' : 'Roughness';
  }
}

class Display extends OperationNode {
  @observable
  accessor settings: DisplaySettings = {
    transparent: false,
    blendMode: BlendMode.Alpha,
    cullMode: CullMode.None,
    depthWriteEnabled: true,
    lit: false,
  };

  private readonly clearCoat = new DisplayInput(this, 'clearCoat');
  readonly coatRoughness = new DisplayInput(this, 'coatRoughness');

  onChange?: () => void;

  constructor(nodeDescriptor?: GraphNodeDescriptor) {
    super('Display', 'Display', nodeDescriptor?.id)

    if (nodeDescriptor?.settings) {
      this.settings = {
        ...this.settings,
        ...nodeDescriptor.settings,
      }
    }

    this.inputPorts = [
      new DisplayInput(this, 'rgb'),
      new DisplayInput(this, 'a'),
      new DisplayInput(this, 'metallic'),
      new DisplayInput(this, 'roughness'),
      new DisplayInput(this, 'occlusion'),
      new DisplayInput(this, 'normal'),
      this.clearCoat,
      this.coatRoughness,
    ];
    this.inputPorts[3].value!.value = 0.5;
    this.inputPorts[4].value!.value = 1;
    this.inputPorts[5].value!.value = [0, 0, 1];
    this.coatRoughness.value!.value = 0.1;

    if (this.settings.model === 'pbr') {
      for (const { port, value } of nodeDescriptor?.portValues ?? []) {
        if ((port === 'clearCoat' || port === 'coatRoughness') && typeof value !== 'number') {
          throw new Error('Invalid PBR input ' + port);
        }
        if (!Array.isArray(value) ? !Number.isFinite(value) : !value.every(Number.isFinite)) {
          throw new Error('Invalid PBR input ' + port);
        }
      }
      this.inputPorts[0].value!.value = [1, 1, 1, 1];
      this.inputPorts[1].value!.value = 1;
    }

    reaction(
      () => ({
        ...this.settings,
      }),
      () => {
        this.notify()
      },
    )
  }

  get model(): LightingModel {
    return this.settings.model ?? (this.settings.lit ? 'blinn-phong' : 'unlit');
  }

  @action
  setModel(model: LightingModel) {
    if (model === this.model) return;
    const { transparent, depthWriteEnabled, legacyRenderState } = this.settings;
    if (model === 'pbr') {
      this.settings.legacyRenderState = { transparent, depthWriteEnabled };
      this.settings.transparent = false;
      this.settings.depthWriteEnabled = true;
    } else if (legacyRenderState) {
      this.settings.transparent = legacyRenderState.transparent;
      this.settings.depthWriteEnabled = legacyRenderState.depthWriteEnabled;
      delete this.settings.legacyRenderState;
    }
    this.settings.model = model;
    this.settings.lit = model !== 'unlit';
  }

  createDescriptor(includeConnectedDefaults = false): GraphNodeDescriptor {
    const descriptor = super.createDescriptor(includeConnectedDefaults || this.settings.model !== undefined);
    descriptor.settings = { ...this.settings };
    if (this.settings.model !== undefined) {
      delete descriptor.settings.lit;
    } else {
      // Leave untouched legacy descriptors free of PBR-only defaults.
      descriptor.portValues = descriptor.portValues?.filter(({ port }) => port === 'rgb' || port === 'a');
    }
    return descriptor;
  }

  getExpression(editMode: boolean): [string, DataType] {
    const opaque = this.model === 'pbr';
    const alpha = opaque ? '1.0' : this.inputPorts[1].getValue(editMode)[0];

    const [varA, dataType] = this.inputPorts[0].getValue(editMode);

    if (dataType === 'float') {
      return [`vec4f(${varA}, 0, 0, ${alpha})`, 'vec4f'];
    }

    if (dataType === 'vec2f') {
      return [`vec4f(${varA}, 0, ${alpha})`, 'vec4f'];
    }

    if (dataType === 'vec3f') {
      return [`vec4f(${varA}, ${alpha})`, 'vec4f'];
    }

    if (opaque || this.inputPorts[1].edge) {
      return [`vec4f((${varA}).rgb, ${alpha})`, 'vec4f'];
    }

    return [varA, 'vec4f'];
  }

  get usesNormal() {
    const port = this.inputPorts[5];
    const value = port.value?.value;
    return !!port.edge || (Array.isArray(value) && (value[0] !== 0 || value[1] !== 0 || value[2] !== 1));
  }

  usesCoat(editMode: boolean) {
    // Editor defaults are live uniforms. Only a runtime literal can remove this layer.
    return editMode || !!this.clearCoat.edge || this.clearCoat.value!.value !== 0;
  }

  output(editMode: boolean): string {
    const [value] = this.getExpression(editMode)

    if (this.settings.model === 'pbr') {
      const scalar = (port: InputPort) => {
        const [expression, type] = port.getValue(editMode);
        if (type !== 'float') throw new Error('PBR ' + port.name + ' must be a scalar');
        return expression;
      };
      const [metallic, roughness, occlusion] = this.inputPorts.slice(2, 5).map(scalar);
      const coat = this.usesCoat(editMode)
        ? `let surfaceCoat = vec2f(${scalar(this.clearCoat)}, ${scalar(this.coatRoughness)});`
        : '';
      return `var fragOut = ${value};
        let surfaceMetallic = f32(${metallic});
        let surfaceRoughness = f32(${roughness});
        let surfaceOcclusion = f32(${occlusion});
        ${coat}
        ${this.usesNormal ? 'let surfaceNormal = (' + this.inputPorts[5].getValue(editMode)[0] + ').xyz;' : ''}`;
    }
    return `var fragOut = ${value};`;
  }

  notify(_notification?: GraphNotification) {
    if (this.onChange) {
      this.onChange()
    }
  }
}

export default Display;
