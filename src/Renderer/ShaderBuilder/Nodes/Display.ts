import { observable, reaction } from 'mobx';
import type { DataType, GraphNodeDescriptor } from '../GraphDescriptor';
import OperationNode from '../OperationNode';
import InputPort from '../Ports/InputPort';
import type GraphNotification from '../GraphNotification';
import { BlendMode, CullMode, type DisplaySettings } from '../Types';

class Display extends OperationNode {
  @observable
  accessor settings: DisplaySettings = {
    transparent: false,
    blendMode: BlendMode.Alpha,
    cullMode: CullMode.None,
    depthWriteEnabled: true,
    lit: false,
  };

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
      new InputPort(this, 'vec4f', 'rgb'),
      new InputPort(this, 'float', 'a'),
    ]

    if (this.settings.model === 'pbr') {
      for (const { port, value } of nodeDescriptor?.portValues ?? []) {
        if (!Array.isArray(value) ? !Number.isFinite(value) : !value.every(Number.isFinite)) {
          throw new Error('Invalid PBR input ' + port);
        }
      }
      const metallic = new InputPort(this, 'float', 'metallic');
      const roughness = new InputPort(this, 'float', 'roughness');
      roughness.value!.value = 0.5;
      this.inputPorts[0].value!.value = [1, 1, 1, 1];
      this.inputPorts[1].value!.value = 1;
      this.inputPorts.push(metallic, roughness);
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

  createDescriptor(includeConnectedDefaults = false): GraphNodeDescriptor {
    const descriptor = super.createDescriptor(includeConnectedDefaults)

    descriptor.settings = this.settings;

    return descriptor
  }

  getExpression(editMode: boolean): [string, DataType] {
    const [alpha] = this.inputPorts[1].getValue(editMode)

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

    if (this.inputPorts[1].edge) {
      return [`vec4f((${varA}).rgb, ${alpha})`, 'vec4f'];
    }

    return [varA, 'vec4f'];
  }

  output(editMode: boolean): string {
    const [value] = this.getExpression(editMode)

    if (this.settings.model === 'pbr') {
      const [metallic, roughness] = this.inputPorts.slice(2).map(port => {
        const [expression, type] = port.getValue(editMode);
        if (type !== 'float') throw new Error('PBR ' + port.name + ' must be a scalar');
        return expression;
      });
      return `var fragOut = ${value};
        let surfaceMetallic = f32(${metallic});
        let surfaceRoughness = f32(${roughness});`;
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
