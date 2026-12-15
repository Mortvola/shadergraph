import { observable, runInAction } from 'mobx';
import { lerp } from '../Math';
import type { PSValueDescriptor} from '../ParticleSystem/Types';
import { PSValueType } from '../ParticleSystem/Types';
import PSCurve from './PSCurve';
import type { PropertyType } from './Types';
import PropertyBase from './PropertyBase';

class PSValue extends PropertyBase {
  // Methods for type
  @observable
  private accessor _type = PSValueType.Constant;

  get valueType(): PSValueType {
    return this._type
  }

  set valueType(value: PropertyType<PSValueType>) {
    runInAction(() => {
      this._type = value.value;
      if (value.override !== undefined) {
        this.override = value.override
      }
    })
  }

  // Methods for value
  @observable
  private accessor _value: [number, number] = [1, 1];

  get value(): [number, number] {
    return this._value;
  }

  set value(value: PropertyType<[number,  number]>) {
    runInAction(() => {
      this._value = value.value;
      if (value.override !== undefined) {
        this.override = value.override
      }
    })
  }

  // Methods for curve
  @observable
  accessor curve: [PSCurve, PSCurve];

  // Methods for curve range
  @observable
  private accessor _curveRange: [number, number] = [0, 1];

  get curveRange(): [number, number] {
    return this._curveRange;
  }

  set curveRange(value: PropertyType<[number,  number]>) {
    runInAction(() => {
      this._curveRange = value.value;
      if (value.override !== undefined) {
        this.override = value.override
      }
    })
  }

  constructor(
    descriptor?: PSValueDescriptor,
    defaultDescriptor?: PSValueDescriptor,
    onChange?: () => void,
  ) {
    super()

    this.curve = [new PSCurve(this), new PSCurve(this)]

    const d = descriptor ?? defaultDescriptor;
    if (d) {
      this.applyDescriptor(d)
    }

    this.onChange = onChange;

    this.reactOnChange(() => ({
      override: this.override,
      type: this._type,
      value: this._value,
      curveRange: this._curveRange,
      curve: [
        { points: this.curve[0].points },
        { points: this.curve[1].points },
      ],
    }))
  }

  update(descriptor?: PSValueDescriptor, override = false) {
    if (descriptor) {
      runInAction(() => {
        this.applyDescriptor(descriptor);
        this.override = override;
      });
    }
  }

  replaceDescriptor(descriptor: PSValueDescriptor, override: boolean) {
    this.disableReaction();
    try {
      this.update(descriptor, override);
    } finally {
      this.enableReaction();
    }
  }

  applyDescriptor(descriptor: PSValueDescriptor) {
    this.valueType = { value: descriptor.type ?? PSValueType.Constant };
    this.value = { value: (descriptor.value !== undefined
      ? [descriptor.value[0], descriptor.value[1]]
      : [1, 1]) };
    this.curve = [
      PSCurve.fromDescriptor(
        (descriptor?.curve && descriptor?.curve.length > 0) ? descriptor.curve![0] : undefined,
        this,
      ),
      PSCurve.fromDescriptor(
        (descriptor?.curve && descriptor?.curve.length > 1) ? descriptor.curve![1] : undefined,
        this,
      ),
    ];
    this.curveRange = { value: [
      descriptor.curveRange ? descriptor.curveRange[0] : 0,
      descriptor.curveRange ? descriptor.curveRange[1] : 1,
    ]}
  }

  toDescriptor(overridesOnly: boolean): PSValueDescriptor | undefined {
    if (!overridesOnly || this.override) {
      return ({
        type: this.valueType,
        value: [...this.value],
        curve: [this.curve[0].toDescriptor(), this.curve[1].toDescriptor()],
        curveRange: [...this.curveRange],
      })
    }
  }

  getValue(t: number, random = Math.random) {
    switch (this.valueType) {
      case PSValueType.Constant:
        return this.value[0];

      case PSValueType.Random:
        return lerp(this.value[0], this.value[1], random());

      case PSValueType.Curve: {
        const v = this.curve[0].getValue(t) ?? 1;
        return lerp(this.curveRange[0], this.curveRange[1], v);
      }
    }

    return 1;
  }
}

export default PSValue;
