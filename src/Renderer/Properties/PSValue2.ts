import { observable, runInAction } from 'mobx';
import PSCurve from './PSCurve';
import { type PropertyType } from './Types';

type PSValue2Parent = { override: boolean };

class PSValue2 {
  @observable
  private accessor _value: [number, number] = [1, 1]

  get value(): [number, number] {
    return this._value;
  }

  set value(value: PropertyType<[number,  number]>) {
    runInAction(() => {
      this._value = value.value;
      if (this.parent && value.override !== undefined) {
        this.parent.override = value.override
      }
    })
  }

  curve: [PSCurve, PSCurve]

  @observable
  private accessor _curveRange: [number, number] = [0, 1]

  get curveRange(): [number, number] {
    return this._curveRange;
  }

  set curveRange(value: PropertyType<[number,  number]>) {
    runInAction(() => {
      this._curveRange = value.value;
      if (this.parent && value.override !== undefined) {
        this.parent.override = value.override
      }
    })
  }

  parent?: PSValue2Parent;

  constructor(parent: PSValue2Parent) {
    this.parent = parent;

    this.curve = [new PSCurve(parent), new PSCurve(parent)]
  }
}

export default PSValue2;
