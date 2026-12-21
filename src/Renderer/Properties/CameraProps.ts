import { cameraProperties } from '../../Properties/Components';
import type { OverrideDescriptorOf } from '../../Properties/Schema';
import CameraRuntime, { type CameraSettings } from '../CameraRuntime';
import type RenderNode from '../Drawables/SceneNodes/RenderNode';
import { AuthoredProperty } from './Property';
import PropsBase from './PropsBase';
import { removeUndefinedKeys } from './Types';

export type CameraDescriptor = OverrideDescriptorOf<typeof cameraProperties>;

export default class CameraProps extends PropsBase {
  readonly exposureEV: AuthoredProperty<number>;
  readonly whiteBalanceK: AuthoredProperty<number>;
  readonly tint: AuthoredProperty<number>;
  readonly exposureMode: AuthoredProperty<CameraSettings['exposureMode']>;
  readonly toneMapping: AuthoredProperty<CameraSettings['toneMapping']>;
  readonly colorPipeline: AuthoredProperty<CameraSettings['colorPipeline']>;
  readonly projection: AuthoredProperty<CameraSettings['projection']>;
  readonly fieldOfView: AuthoredProperty<number>;
  readonly orthographicSize: AuthoredProperty<number>;
  readonly nearClip: AuthoredProperty<number>;
  readonly farClip: AuthoredProperty<number>;
  private runtime?: CameraRuntime;

  constructor(descriptor?: CameraDescriptor) {
    super();
    const data = cameraProperties.decode(descriptor);
    const fields = cameraProperties.fields;
    this.exposureEV = new AuthoredProperty(data.exposureEV, fields.exposureEV.defaultValue);
    this.whiteBalanceK = new AuthoredProperty(data.whiteBalanceK, fields.whiteBalanceK.defaultValue);
    this.tint = new AuthoredProperty(data.tint, fields.tint.defaultValue);
    this.exposureMode = new AuthoredProperty(data.exposureMode, fields.exposureMode.defaultValue);
    this.toneMapping = new AuthoredProperty(data.toneMapping, fields.toneMapping.defaultValue);
    this.colorPipeline = new AuthoredProperty(data.colorPipeline, fields.colorPipeline.defaultValue);
    this.projection = new AuthoredProperty(data.projection, fields.projection.defaultValue);
    this.fieldOfView = new AuthoredProperty(data.fieldOfView, fields.fieldOfView.defaultValue);
    this.orthographicSize = new AuthoredProperty(data.orthographicSize, fields.orthographicSize.defaultValue);
    this.nearClip = new AuthoredProperty(data.nearClip, fields.nearClip.defaultValue);
    this.farClip = new AuthoredProperty(data.farClip, fields.farClip.defaultValue);
  }

  bind(node: RenderNode) {
    return this.runtime ??= new CameraRuntime(node, this.settings);
  }

  get settings(): CameraSettings {
    return {
      exposureEV: this.exposureEV.get(),
      whiteBalanceK: this.whiteBalanceK.get(),
      tint: this.tint.get(),
      exposureMode: this.exposureMode.get(),
      toneMapping: this.toneMapping.get(),
      colorPipeline: this.colorPipeline.get(),
      projection: this.projection.get(), fieldOfView: this.fieldOfView.get(),
      orthographicSize: this.orthographicSize.get(), nearClip: this.nearClip.get(), farClip: this.farClip.get(),
    };
  }

  applyModifications(descriptor: CameraDescriptor, override: boolean, reset = false) {
    const data = reset ? cameraProperties.decode(descriptor) : cameraProperties.decodeOverrides(descriptor);
    this.exposureEV.applyModifications(data.exposureEV, override);
    this.whiteBalanceK.applyModifications(data.whiteBalanceK, override);
    this.tint.applyModifications(data.tint, override);
    this.exposureMode.applyModifications(data.exposureMode, override);
    this.toneMapping.applyModifications(data.toneMapping, override);
    this.colorPipeline.applyModifications(data.colorPipeline, override);
    this.projection.applyModifications(data.projection, override);
    this.fieldOfView.applyModifications(data.fieldOfView, override);
    this.orthographicSize.applyModifications(data.orthographicSize, override);
    this.nearClip.applyModifications(data.nearClip, override);
    this.farClip.applyModifications(data.farClip, override);
    this.runtime?.syncAuthored(data);
  }

  toDescriptor(overridesOnly: boolean) {
    if (!overridesOnly) return this.settings;
    return removeUndefinedKeys({
      exposureEV: this.exposureEV.toDescriptor(true),
      whiteBalanceK: this.whiteBalanceK.toDescriptor(true),
      tint: this.tint.toDescriptor(true),
      exposureMode: this.exposureMode.toDescriptor(true),
      toneMapping: this.toneMapping.toDescriptor(true),
      colorPipeline: this.colorPipeline.toDescriptor(true),
      projection: this.projection.toDescriptor(true), fieldOfView: this.fieldOfView.toDescriptor(true),
      orthographicSize: this.orthographicSize.toDescriptor(true), nearClip: this.nearClip.toDescriptor(true),
      farClip: this.farClip.toDescriptor(true),
    });
  }
}
