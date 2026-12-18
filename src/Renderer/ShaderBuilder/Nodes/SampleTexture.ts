import { observable, reaction } from 'mobx';
import { textureInterpretation, type TextureInterpretation } from '../../Textures/TextureInterpretation';
import OperationNode from '../OperationNode';
import AlphaPort from '../Ports/AlphaPort';
import BluePort from '../Ports/BluePort';
import GreenPort from '../Ports/GreenPort';
import InputPort from '../Ports/InputPort';
import OutputPort from '../Ports/OutputPort';
import RedPort from '../Ports/RedPort';
import type { DataType, GraphNodeDescriptor } from '../GraphDescriptor';
import RGBPort from '../Ports/RGBPort';

export type SampleTextureSettings = {
  addressModeU: string,
  addressModeV: string,
  minFilter: string,
  magFilter: string,
  mipmapFilter: string,
  interpretation?: TextureInterpretation,
}

class SampleTexture extends OperationNode {
  textureName?: string;
  samplerName: string | null = null;

  @observable
  accessor settings: SampleTextureSettings = {
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    minFilter: 'nearest',
    magFilter: 'nearest',
    mipmapFilter: 'nearest',
  };

  constructor(descriptor?: GraphNodeDescriptor) {
    super('SampleTexture', 'SampleTexture', descriptor?.id)

    if (descriptor?.settings) {
      this.settings = {
        ...this.settings,
        ...descriptor.settings,
      }
    }

    this.inputPorts = [
      new InputPort(this, 'texture2D', 'texture'),
      new InputPort(this, 'uv', 'uv'),
    ];

    this.outputPort = [
      new OutputPort(this, 'vec4f', 'rgba'),
      new RGBPort(this, 'vec3f', 'rgb'),
      new RedPort(this, 'float', 'r'),
      new GreenPort(this, 'float', 'g'),
      new BluePort(this, 'float', 'b'),
      new AlphaPort(this, 'float', 'a'),
    ];

    reaction(
      () => ({
        ...this.settings,
      }),
      () => {
        this.notify()
      },
    )
  }

  get interpretation(): TextureInterpretation {
    return textureInterpretation(this.settings.interpretation);
  }

  get samplerSettings(): Omit<SampleTextureSettings, 'interpretation'> {
    // Keep unknown sampler options from saved graphs, excluding the texture view choice.
    const settings = { ...this.settings };
    delete settings.interpretation;
    return settings;
  }

  getDataType(): DataType {
    return 'vec4f'
  }

  createDescriptor(includeConnectedDefaults = false): GraphNodeDescriptor {
    const descriptor = super.createDescriptor(includeConnectedDefaults)

    descriptor.settings = this.settings;

    return descriptor
  }

  getExpression(editMode: boolean): [string, DataType] {
    const texture = this.textureName ?? this.inputPorts[0].getValue(editMode)[0];
    if (!texture) {
      return ['vec4f(1.0, 0.0, 1.0, 1.0)', 'vec4f'];
    }

    const sampler = this.samplerName;
    const [textCoord] = this.inputPorts[1].getValue(editMode);
    return [`textureSample(${texture}, ${sampler}, ${textCoord})`, 'vec4f'];
  }
}

export default SampleTexture;
