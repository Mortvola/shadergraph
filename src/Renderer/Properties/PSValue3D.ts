import { observable, runInAction } from 'mobx';
import { lerp } from '../Math';
import { PSValueType, type PSValueDescriptor, type PSValue3DDescriptor } from '../ParticleSystem/Types';
import PropertyBase from './PropertyBase';
import PSCurve from './PSCurve';
import PSValue2 from './PSValue2'
import { type PropertyType } from './Types';

class PSValue3D extends PropertyBase {
  @observable
  private accessor _separateAxes = false

  set separateAxes(value: PropertyType<boolean>) {
    runInAction(() => {
      this._separateAxes = value.value;
      if (value.override !== undefined) {
        this.override = value.override
      }
    })
  }

  get separateAxes(): boolean {
    return this._separateAxes
  }

  @observable.ref
  accessor values: [PSValue2, PSValue2, PSValue2]

  @observable
  private accessor _style = PSValueType.Constant

  get style(): PSValueType {
    return this._style
  }

  set style(value: PropertyType<PSValueType>) {
    runInAction(() => {
      this._style = value.value;
      if (value.override !== undefined) {
        this.override = value.override
      }
    })
  }

  constructor(
    descriptor?: PSValue3DDescriptor,
    defaultDescriptor?: PSValue3DDescriptor,
    onChange?: () => void,
  ) {
    super()

    this.values = [new PSValue2(this), new PSValue2(this), new PSValue2(this)]

    const d = descriptor ?? defaultDescriptor;
    if (d) {
      this.applyDescriptor(d)
    }

    this.onChange = onChange;

    this.reactOnChange(() => ({
      override: this.override,
      separateAces: this._separateAxes,
      style: this._style,
      values: this.values.map((v) => v.observables()),
    }))
  }

  update(descriptor?: PSValue3DDescriptor, override = false) {
    if (descriptor) {
      runInAction(() => {
        this.applyDescriptor(descriptor);
        this.override = override;
      });
    }
  }

  replaceDescriptor(descriptor: PSValue3DDescriptor, override: boolean) {
    this.disableReaction();
    try {
      this.update(descriptor, override);
    } finally {
      this.enableReaction();
    }
  }

  applyDescriptor(descriptor: PSValue3DDescriptor & { value?: [number, number] }) {
    this.separateAxes = { value: descriptor.separateAxes };
    this.style = { value: descriptor.type ?? PSValueType.Constant };

    if (descriptor.values !== undefined) {
      this.values = [
        this.applyValueDescriptor(descriptor.values[0]),
        this.applyValueDescriptor(descriptor.values[1]),
        this.applyValueDescriptor(descriptor.values[2]),
      ]
    }
    else if (descriptor.value !== undefined) {
      // TODO: This is here to support older descriptors. Remove when no longer needed
      this.values[0].value = { value: [...descriptor.value] }
      this.values[1].value = { value: [...descriptor.value] }
      this.values[2].value = { value: [...descriptor.value] }
    }
  }

  applyValueDescriptor(descriptor: PSValueDescriptor): PSValue2 {
    const value = new PSValue2(this)

    value.value = { value: descriptor.value !== undefined
      ? [descriptor.value![0], descriptor.value![1]]
      : [1, 1],
    };
    value.curve = [
      PSCurve.fromDescriptor(
        (descriptor?.curve && descriptor?.curve.length > 0) ? descriptor.curve![0] : undefined, this,
      ),
      PSCurve.fromDescriptor(
        (descriptor?.curve && descriptor?.curve.length > 1) ? descriptor.curve![1] : undefined, this,
      ),
    ];
    value.curveRange = { value: [
      descriptor.curveRange ? descriptor.curveRange[0] : 0,
      descriptor.curveRange ? descriptor.curveRange[1] : 1,
    ]}

    return value;
  }

  toDescriptor(overridesOnly: boolean): PSValue3DDescriptor | undefined {
    if (!overridesOnly || this.override) {
      return ({
        separateAxes: this.separateAxes,
        type: this.style,
        values: [
          this.toValueDescriptor(this.values[0]),
          this.toValueDescriptor(this.values[1]),
          this.toValueDescriptor(this.values[2]),
        ],
      })
    }
  }

  toValueDescriptor(value: PSValue2): PSValueDescriptor {
    return ({
      value: [...value.value],
      curve: [value.curve[0].toDescriptor(), value.curve[1].toDescriptor()],
      curveRange: [...value.curveRange],
    })
  }

  getValue(t: number, random = Math.random): [number, number, number] {
    if (this.separateAxes) {
      return [
        this.getAxisValue(this.values[0], this.style, t, random),
        this.getAxisValue(this.values[1], this.style, t, random),
        this.getAxisValue(this.values[2], this.style, t, random),
      ]
    }

    const v = this.getAxisValue(this.values[0], this.style, t, random)

    return [v, v, v]
  }

  getAxisValue(value: PSValue2, style: PSValueType, t: number, random = Math.random) {
    switch (style) {
      case PSValueType.Constant:
        return value.value[0];

      case PSValueType.Random:
        return lerp(value.value[0], value.value[1], random());

      case PSValueType.Curve: {
        const v = value.curve[0].getValue(t) ?? 1;
        return lerp(value.curveRange[0], value.curveRange[1], v);
      }
    }

    return 1;
  }
}

export default PSValue3D;
