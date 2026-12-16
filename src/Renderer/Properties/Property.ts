import { comparer, observable, runInAction, toJS } from 'mobx';
import { RenderAlignment, RenderMode, ShapeType, SpaceType } from '../ParticleSystem/Types';
import PropertyBase from './PropertyBase';
import { vec3n, type Vec3n } from 'wgpu-matrix';

export class Property<T, D = T> extends PropertyBase {
  @observable protected accessor value: T;

  private inherited?: { value: T };

  protected assign(value: T, override: boolean) {
    if (override && !this.override) this.inherited = { value: this.value };
    if (!override) this.inherited = undefined;
    this.value = value;
    this.override = override;
  }

  set(value?: T, override = false) {
    if (value !== undefined) runInAction(() => this.assign(value, override));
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
    this.disableReaction();
    try {
      runInAction(() => this.assign(value, override));
    } finally {
      this.enableReaction();
    }
  }

  get(): T {
    return this.value;
  }

  constructor(
    value: T | undefined,
    defaultValue: T,
    onChange?: () => void,
  ) {
    super()

    this.value = value ?? defaultValue

    this.onChange = onChange
    this.reactOnChange(() => ({ value: this.value, override: this.override }))
  }

  toDescriptor(overridesOnly: boolean): D | undefined {
    // Only output the descriptor if this a base property or if this is an override
    if (!overridesOnly || this.override) {
      return toJS(this.value) as unknown as D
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

export class PSVec3Type extends Property<Vec3n, Vec3n> {
  constructor(
    value?: Vec3n,
    defaultValue = vec3n.create(),
    onChange?: () => void,
  ) {
    super(value, defaultValue, onChange)
  }

  toDescriptor(overridesOnly: boolean): Vec3n | undefined {
    // Only output the descriptor if this a base property or if this is an override
    if (!overridesOnly || this.override) {
      return vec3n.create(...this.value)
    }
  }
}
