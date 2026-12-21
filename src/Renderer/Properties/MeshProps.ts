import { observable, runInAction } from 'mobx';
import { meshDefaults, meshProperties, type GeometryFields, type MeshGeometry } from '../../Properties/Mesh';
import type { OverrideDescriptorOf } from '../../Properties/Schema';
import { shapeDefinition } from '../Drawables/Shapes/ShapeRegistry';
import MeshRuntime from '../MeshRuntime';
import { AuthoredProperty, SnapshotProperty } from './Property';
import PropsBase from './PropsBase';
import { removeUndefinedKeys } from './Types';

export type MeshPropsDescriptor = OverrideDescriptorOf<typeof meshProperties>;
const fields = meshProperties.fields;

// Keep stable wrappers during parameter edits. A shape change builds only the
// new shape's wrappers, so inactive fields cannot leak into a save or preview.
function geometryProps(data: MeshGeometry, override = false) {
  const definition = shapeDefinition(data.type);
  const keys = ['type', ...definition.keys] as const;
  type Key = typeof keys[number];
  const values: Partial<GeometryFields> = data;
  const properties = Object.fromEntries(keys.map(key => {
    const value = values[key];
    if (value === undefined) throw new TypeError('Missing Mesh parameter ' + key);
    const property = new SnapshotProperty(value);
    if (override) property.replace(value, true);
    return [key, property];
  })) as { readonly [K in Key]: SnapshotProperty<GeometryFields[K]> };

  return {
    ...properties,
    get hasOverrides() { return keys.some(key => properties[key].override); },
    get settings(): MeshGeometry {
      return Object.fromEntries(keys.map(key => [key, properties[key].get()])) as MeshGeometry;
    },
    applyModifications(patch: Partial<GeometryFields>, local: boolean) {
      for (const key of keys) {
        const property: SnapshotProperty<GeometryFields[Key]> = properties[key];
        property.applyModifications(patch[key], local);
      }
    },
    toDescriptor(overridesOnly: boolean) {
      const entries = keys.filter(key => !overridesOnly || properties[key].override);
      return entries.length ? Object.fromEntries(entries.map(key => [key, properties[key].get()])) : undefined;
    },
  };
}

export default class MeshProps extends PropsBase {
  @observable.ref accessor geometry: ReturnType<typeof geometryProps>;
  readonly edgeMaterialId: AuthoredProperty<number | undefined>;
  readonly materialId: AuthoredProperty<number | undefined>;
  readonly castShadows: AuthoredProperty<boolean>;
  readonly runtime: MeshRuntime;
  @observable accessor geometryError: string | undefined;

  constructor(descriptor?: MeshPropsDescriptor) {
    super();
    const data = meshProperties.decode(descriptor);
    this.geometry = geometryProps(data.geometry);
    this.edgeMaterialId = new AuthoredProperty(data.edgeMaterialId, fields.edgeMaterialId.defaultValue);
    this.materialId = new AuthoredProperty(data.materialId, fields.materialId.defaultValue);
    this.castShadows = new AuthoredProperty(data.castShadows, fields.castShadows.defaultValue);
    this.runtime = new MeshRuntime(data);
  }

  override get hasOverrides() {
    return this.geometry.hasOverrides || this.edgeMaterialId.override
      || this.materialId.override || this.castShadows.override;
  }

  applyModifications(descriptor: MeshPropsDescriptor, override: boolean, reset = false, fromStorage = false) {
    const data = reset ? meshProperties.decode(descriptor) : meshProperties.decodeOverrides(descriptor);
    runInAction(() => {
      if (data.geometry) {
        // A parent edit can invalidate an existing descendant combination. Preserve
        // its authored leaves for repair and keep the last renderable geometry.
        const replacement = data.geometry.type !== undefined;
        const base = replacement ? meshDefaults(data.geometry.type) : this.geometry.settings;
        const next = { ...base, ...data.geometry } as MeshGeometry;
        try {
          this.runtime.setGeometry(next);
          this.geometryError = undefined;
        } catch (error) {
          if (!fromStorage || !(error instanceof RangeError)) throw error;
          this.geometryError = error.message;
        }
        if (next.type !== this.geometry.type.get()) this.geometry = geometryProps(next, override);
        else this.geometry.applyModifications(replacement ? next : data.geometry, override);
      }
      if (reset || Object.hasOwn(descriptor, 'materialId')) {
        this.materialId.replace(data.materialId, override);
        this.runtime.materialId = data.materialId;
      }
      if (reset || Object.hasOwn(descriptor, 'edgeMaterialId')) {
        this.edgeMaterialId.replace(data.edgeMaterialId, override);
        this.runtime.edgeMaterialId = data.edgeMaterialId;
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
    this.runtime.edgeMaterialId = this.edgeMaterialId.get();
    this.runtime.castShadows = this.castShadows.get();
    this.runtime.material.reset();
  }

  toDescriptor(overridesOnly: boolean): MeshPropsDescriptor | undefined {
    if (!overridesOnly) {
      return meshProperties.encode({
        edgeMaterialId: this.edgeMaterialId.get(),
        geometry: this.geometry.settings, materialId: this.materialId.get(), castShadows: this.castShadows.get(),
      });
    }
    return removeUndefinedKeys(meshProperties.encodeOverrides({
      geometry: this.geometry.toDescriptor(true),
      materialId: this.materialId.toDescriptor(true),
      edgeMaterialId: this.edgeMaterialId.toDescriptor(true),
      castShadows: this.castShadows.toDescriptor(true),
    }));
  }
}
