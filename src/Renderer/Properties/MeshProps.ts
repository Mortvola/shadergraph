import { observable, runInAction } from 'mobx';
import { meshProperties, type MeshGeometry } from '../../Properties/Mesh';
import type { OverrideDescriptorOf } from '../../Properties/Schema';
import MeshRuntime from '../MeshRuntime';
import { AuthoredProperty } from './Property';
import PropsBase from './PropsBase';
import { removeUndefinedKeys } from './Types';

export type MeshPropsDescriptor = OverrideDescriptorOf<typeof meshProperties>;
const fields = meshProperties.fields;

class GeometryProps extends PropsBase {
  readonly type: AuthoredProperty<MeshGeometry['type']>;
  readonly width: AuthoredProperty<number>;
  readonly height: AuthoredProperty<number>;
  readonly depth: AuthoredProperty<number>;
  readonly bevelRadius: AuthoredProperty<number>;
  readonly bevelSegments: AuthoredProperty<number>;

  constructor(data: MeshGeometry) {
    super();
    const defaults = fields.geometry.fields;
    this.type = new AuthoredProperty(data.type, defaults.type.defaultValue);
    this.width = new AuthoredProperty(data.width, defaults.width.defaultValue);
    this.height = new AuthoredProperty(data.height, defaults.height.defaultValue);
    this.depth = new AuthoredProperty(data.depth, defaults.depth.defaultValue);
    this.bevelRadius = new AuthoredProperty(data.bevelRadius, defaults.bevelRadius.defaultValue);
    this.bevelSegments = new AuthoredProperty(data.bevelSegments, defaults.bevelSegments.defaultValue);
  }

  get settings(): MeshGeometry {
    return {
      type: this.type.get(), width: this.width.get(), height: this.height.get(), depth: this.depth.get(),
      bevelRadius: this.bevelRadius.get(), bevelSegments: this.bevelSegments.get(),
    };
  }

  applyModifications(data: Partial<MeshGeometry>, override: boolean) {
    this.type.applyModifications(data.type, override);
    this.width.applyModifications(data.width, override);
    this.height.applyModifications(data.height, override);
    this.depth.applyModifications(data.depth, override);
    this.bevelRadius.applyModifications(data.bevelRadius, override);
    this.bevelSegments.applyModifications(data.bevelSegments, override);
  }

  toDescriptor(overridesOnly: boolean) {
    if (!overridesOnly) return this.settings;
    return removeUndefinedKeys({
      type: this.type.toDescriptor(true), width: this.width.toDescriptor(true),
      height: this.height.toDescriptor(true), depth: this.depth.toDescriptor(true),
      bevelRadius: this.bevelRadius.toDescriptor(true), bevelSegments: this.bevelSegments.toDescriptor(true),
    });
  }
}

export default class MeshProps extends PropsBase {
  readonly geometry: GeometryProps;
  readonly materialId: AuthoredProperty<number | undefined>;
  readonly castShadows: AuthoredProperty<boolean>;
  readonly runtime: MeshRuntime;
  @observable accessor geometryError: string | undefined;

  constructor(descriptor?: MeshPropsDescriptor) {
    super();
    const data = meshProperties.decode(descriptor);
    this.geometry = new GeometryProps(data.geometry);
    this.materialId = new AuthoredProperty(data.materialId, fields.materialId.defaultValue);
    this.castShadows = new AuthoredProperty(data.castShadows, fields.castShadows.defaultValue);
    this.runtime = new MeshRuntime(data);
  }

  override get hasOverrides() {
    return this.geometry.hasOverrides || this.materialId.override || this.castShadows.override;
  }

  applyModifications(descriptor: MeshPropsDescriptor, override: boolean, reset = false, fromStorage = false) {
    const data = reset ? meshProperties.decode(descriptor) : meshProperties.decodeOverrides(descriptor);
    runInAction(() => {
      if (data.geometry) {
        // A parent edit can invalidate an existing descendant combination. Preserve
        // its authored leaves for repair and keep the last renderable geometry.
        try {
          this.runtime.setGeometry({ ...this.geometry.settings, ...data.geometry });
          this.geometryError = undefined;
        } catch (error) {
          if (!fromStorage || !(error instanceof RangeError)) throw error;
          this.geometryError = error.message;
        }
        this.geometry.applyModifications(data.geometry, override);
      }
      if (reset || Object.hasOwn(descriptor, 'materialId')) {
        this.materialId.replace(data.materialId, override);
        this.runtime.materialId = data.materialId;
      }
      if (data.castShadows !== undefined) {
        this.castShadows.replace(data.castShadows, override);
        this.runtime.castShadows = data.castShadows;
      }
    });
  }

  resetRuntime() {
    if (!this.geometryError) this.runtime.setGeometry(this.geometry.settings);
    this.runtime.materialId = this.materialId.get();
    this.runtime.castShadows = this.castShadows.get();
    this.runtime.material.reset();
  }

  toDescriptor(overridesOnly: boolean): MeshPropsDescriptor | undefined {
    if (!overridesOnly) {
      return meshProperties.encode({
        geometry: this.geometry.settings, materialId: this.materialId.get(), castShadows: this.castShadows.get(),
      });
    }
    return removeUndefinedKeys(meshProperties.encodeOverrides({
      geometry: this.geometry.toDescriptor(true),
      materialId: this.materialId.toDescriptor(true),
      castShadows: this.castShadows.toDescriptor(true),
    }));
  }
}
