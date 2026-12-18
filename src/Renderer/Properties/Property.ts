import { comparer, observable, reaction, runInAction, toJS } from 'mobx';
import { RenderAlignment, RenderMode, ShapeType, SpaceType } from '../ParticleSystem/Types';
import PropertyBase from './PropertyBase';
import { vec3n, type Vec3n } from 'wgpu-matrix';

// The scene owns synchronization and persistence for explicitly edited fields.
// Keep the value observable for the Inspector without installing an autosave reaction.
abstract class AuthoredValue<T, D> extends PropertyBase {
  protected abstract value: T;

  private inherited?: { value: T };

  protected assign(value: T, override: boolean) {
    if (override && !this.override) this.inherited = { value: this.value };
    if (!override) this.inherited = undefined;
    this.value = value;
    this.override = override;
  }

  // A parent changed underneath a local value. Keep the fallback current
  // without notifying consumers or replacing the displayed value.
  refreshInherited(value: T) {
    if (this.override) this.inherited = { value };
  }

  // Only omission clears a local field. Matching the current value leaves
  // membership unchanged, even when an override and its parent are equal.
  replaceOverride(value?: T) {
    if (value === undefined) {
      if (!this.override) return false;
      this.replace(this.inherited ? this.inherited.value : this.value);
    } else {
      if (comparer.structural(value, this.value)) return false;
      this.replace(value, true);
    }
    return true;
  }

  applyModifications(value?: T, override = false) {
    if (value !== undefined) {
      this.replace(value, override);
    }
  }

  replace(value: T, override = false) {
    runInAction(() => this.assign(value, override));
  }

  get(): T {
    return this.value;
  }

  toDescriptor(overridesOnly: boolean): D | undefined {
    // Only output the descriptor if this a base property or if this is an override
    if (!overridesOnly || this.override) {
      return toJS(this.value) as unknown as D
    }
  }
}

export class AuthoredProperty<T, D = T> extends AuthoredValue<T, D> {
  @observable protected accessor value: T;

  constructor(value: T | undefined, defaultValue: T) {
    super();
    this.value = value ?? defaultValue;
  }
}

// Atomic snapshots stay frozen. MobX observes replacement without converting
// nested arrays and point records into mutable observable proxies.
export class SnapshotProperty<T> extends AuthoredValue<T, T> {
  @observable.ref protected accessor value: T;

  constructor(value: T) {
    super();
    this.value = value;
  }
}

// Legacy fields can receive a callback after construction.
export class Property<T, D = T> extends AuthoredProperty<T, D> {
  private callback?: () => void;
  private disposeChange?: () => void;

  get onChange() { return this.callback; }

  set onChange(callback: (() => void) | undefined) {
    if (callback === this.callback) return;
    this.callback = callback;
    if (!callback) {
      this.disposeChange?.();
      this.disposeChange = undefined;
    } else if (!this.disposeChange) {
      this.disposeChange = reaction(
        () => ({ value: this.value, override: this.override }),
        () => this.callback?.(),
      );
    }
  }

  // Editor synchronization also runs for silent replacements.
  onAssign?: (value: unknown) => void;

  protected override assign(value: T, override: boolean) {
    super.assign(value, override);
    this.onAssign?.(value);
  }

  constructor(value: T | undefined, defaultValue: T, onChange?: () => void) {
    super(value, defaultValue);
    this.onChange = onChange;
  }

  set(value?: T, override = false) {
    if (value !== undefined) runInAction(() => this.assign(value, override));
  }

  replace(value: T, override = false) {
    const callback = this.onChange;
    if (!callback) return super.replace(value, override);

    // Loading and replay must stay silent even inside a larger MobX action.
    this.onChange = undefined;
    try {
      super.replace(value, override);
    } finally {
      this.onChange = callback;
    }
  }
}

export class PSBoolean extends Property<boolean, boolean> {
  constructor(
    value?: boolean,
    defaultValue = false,
    onChange?: () => void,
  ) {
    super(value, defaultValue, onChange)
  }
}

export class PSString extends Property<string | undefined, string | undefined> {
  constructor(
    value?: string,
    onChange?: () => void,
  ) {
    super(value, undefined, onChange)
  }
}

export class PSNumber extends Property<number, number> {
  constructor(
    value?: number,
    defaultValue = 0,
    onChange?: () => void,
  ) {
    super(value, defaultValue, onChange)
  }
}

export class PSSpace extends Property<SpaceType, SpaceType> {
  constructor(
    value?: SpaceType,
    defaultValue = SpaceType.Local,
    onChange?: () => void,
  ) {
    super(value, defaultValue, onChange)
  }
}

export class PSRenderMode extends Property<RenderMode, RenderMode> {
  constructor(
    value?: RenderMode,
    defaultValue = RenderMode.Billboard,
    onChange?: () => void,
  ) {
    super(value, defaultValue, onChange)
  }
}

export class PSRenderAlignment extends Property<RenderAlignment, RenderAlignment> {
  constructor(
    value?: RenderAlignment,
    defaultValue = RenderAlignment.View,
    onChange?: () => void,
  ) {
    super(value, defaultValue, onChange)
  }
}

export class PSShapeType extends Property<ShapeType, ShapeType> {
  constructor(
    value?: ShapeType,
    defaultValue = ShapeType.Cone,
    onChange?: () => void,
  ) {
    super(value, defaultValue, onChange)
  }
}

export class PSMaterialItem extends Property<number | undefined, number | undefined> {
  constructor(
    value: number | undefined,
    onChange?: () => void,
  ) {
    super(value, undefined, onChange)
  }
}

export class PSMeshItem extends Property<number | undefined, number | undefined> {
  constructor(
    value: number | undefined,
    onChange?: () => void,
  ) {
    super(value, undefined, onChange)
  }
}

export class PSVec3Type extends AuthoredProperty<Vec3n> {
  toDescriptor(overridesOnly: boolean): Vec3n | undefined {
    // Only output the descriptor if this a base property or if this is an override
    if (!overridesOnly || this.override) {
      return vec3n.create(...this.value)
    }
  }
}
