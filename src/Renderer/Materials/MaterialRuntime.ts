import type { Authored } from '../../Animation/Bindings';
import type { labels, MaterialKey, Slot } from '../../Animation/Material';

export type MaterialMasks = Partial<Record<MaterialKey, number>>;
type ParameterType = keyof typeof labels;
type Value = number | readonly number[];
export interface ParameterHandle {
  readonly valid: boolean;
  readonly id: string;
  readonly type: ParameterType;
  value: Value;
  reset(): void;
}
export interface MaterialHandle {
  parameter(nameOrId: string): ParameterHandle | undefined;
}

// Each placement keeps its own live channels. Bindings retain the array across
// writes, while scripts get a read-only snapshot that cannot bypass validation.
class Parameter implements ParameterHandle {
  readonly channels: number[];
  private snapshot?: readonly number[];
  private defaults: readonly number[];
  private owner?: MaterialRuntime;
  readonly id: string;
  readonly type: ParameterType;
  overridden = false;

  constructor(owner: MaterialRuntime, key: MaterialKey, values: readonly number[]) {
    this.owner = owner;
    const [, , , type, id] = key.split(':');
    this.id = id;
    this.type = type as ParameterType;
    this.channels = [...values];
    this.defaults = values;
  }

  get valid() { return !!this.owner; }
  invalidate() { this.owner = undefined; }

  get value(): Value {
    if (!this.owner) throw new Error('Material parameter is no longer bound');
    return this.channels.length === 1 ? this.channels[0] : (this.snapshot ??= Object.freeze([...this.channels]));
  }

  set value(value: Value) {
    if (!this.owner) throw new Error('Material parameter is no longer bound');
    const size = this.channels.length;
    if (size === 1 ? typeof value !== 'number' : !Array.isArray(value) || value.length !== size) {
      throw new TypeError('Expected ' + this.type + ' material parameter');
    }
    for (let i = 0; i < size; i++) {
      const n = typeof value === 'number' ? value : value[i];
      if (!Number.isFinite(n) || !Number.isFinite(Math.fround(n))) throw new RangeError('Expected finite float');
    }
    this.assign(value, true);
  }

  private assign(value: Value, override: boolean) {
    const owner = this.owner!;
    if (override !== this.overridden) {
      owner.writes += override ? 1 : -1;
      this.overridden = override;
      owner.onIndirectChange?.();
      owner.revision++;
    }
    for (let i = 0; i < this.channels.length; i++) {
      const n = typeof value === 'number' ? value : value[i];
      if (this.channels[i] !== n) {
        this.channels[i] = n;
        this.snapshot = undefined;
        owner.revision++;
      }
    }
  }

  refresh(values: readonly number[]) {
    this.defaults = values;
    if (!this.overridden) this.assign(values, false);
  }

  reset() {
    if (!this.owner) throw new Error('Material parameter is no longer bound');
    this.assign(this.defaults, false);
  }
}

export default class MaterialRuntime implements MaterialHandle {
  readonly slot: Slot;
  onIndirectChange?: () => void;
  revision = 0;
  writes = 0;
  pose?: Authored;
  masks?: MaterialMasks;
  pinned = false;
  resolve?: () => void;
  unsubscribe?: () => void;
  private fields?: Map<MaterialKey, Parameter>;
  private names?: Map<string, Parameter>;

  constructor(slot: Slot) {
    this.slot = slot;
  }

  parameter(nameOrId: string): ParameterHandle | undefined {
    if (!this.unsubscribe) this.resolve?.();
    return this.names?.get(nameOrId);
  }

  channels(key: MaterialKey) { return this.fields?.get(key)?.channels; }
  override(key: MaterialKey) {
    const field = this.fields?.get(key);
    return field?.overridden ? field.channels : undefined;
  }

  // Discovery runs on assignment, clip binding or explicit handle resolution.
  sync(values: Authored, names: Map<MaterialKey, string>) {
    const fields = this.fields ??= new Map();
    const lookup = this.names ??= new Map();
    lookup.clear();
    for (const [key, field] of fields) {
      if (values[key]) continue;
      field.invalidate();
      fields.delete(key);
      if (field.overridden) this.writes--;
      this.revision++;
    }
    for (const [key, name] of names) {
      const channels = values[key]!;
      let field = fields.get(key);
      if (field) field.refresh(channels);
      else fields.set(key, field = new Parameter(this, key, channels));
      lookup.set(name, field);
    }
    // Stable IDs win over display names.
    for (const field of fields.values()) lookup.set(field.id, field);
  }

  setPose(pose?: Authored, masks?: MaterialMasks, pinned = false) {
    if (!pose && !this.pose && this.pinned === pinned) return;
    this.pinned = pinned;
    this.pose = pose;
    this.onIndirectChange?.();
    this.masks = masks;
    this.revision++;
  }

  reset() {
    this.setPose();
    if (this.fields) for (const field of this.fields.values()) field.reset();
  }

  clear() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.fields) for (const field of this.fields.values()) field.invalidate();
    this.fields = undefined;
    this.names = undefined;
    this.writes = 0;
    this.onIndirectChange?.();
    this.setPose();
    this.revision++;
  }
}
