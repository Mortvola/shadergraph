import { observable, runInAction } from 'mobx';
import type { PSColorDescriptor} from '../ParticleSystem/Types';
import { PSColorType } from '../ParticleSystem/Types';
import Gradient from '../ParticleSystem/Gradient';
import type { PropertyType } from './Types';
import PropertyBase from './PropertyBase';

type ColorPair = [number[], number[]];

class PSColor extends PropertyBase {
  @observable
  accessor _type = PSColorType.Constant;

  get style(): PSColorType {
    return this._type
  }

  set style(value: PropertyType<PSColorType>) {
    runInAction(() => {
      this._type = value.value;
      if (value.override !== undefined) {
        this.override = value.override
      }
    })
  }

  @observable
  accessor _color: ColorPair = [[1, 1, 1, 1], [1, 1, 1, 1]];

  get color(): ColorPair {
    return this._color;
  }

  set color(value: PropertyType<ColorPair>) {
    runInAction(() => {
      this._color = value.value;
      if (value.override !== undefined) {
        this.override = value.override
      }
    })
  }

  @observable.ref
  accessor gradients: [Gradient, Gradient];

  constructor(
    descriptor?: PSColorDescriptor, onChange?: () => void,
  ) {
    super();

    this.gradients = [new Gradient(this), new Gradient(this)]

    if (descriptor) {
      this.applyDescriptor(descriptor)
    }

    this.onChange = onChange;

    this.reactOnChange(() => ({
      override: this.override,
      type: this._type,
      color: this._color,
      gradients: [
        {
          alphaKeys: this.gradients[0].alphaKeys,
          colorKeys: this.gradients[0].colorKeys,
        },
        {
          alphaKeys: this.gradients[1].alphaKeys,
          colorKeys: this.gradients[1].colorKeys,
        },
      ],
    }));
  }

  update(descriptor?: PSColorDescriptor, override = false) {
    if (descriptor) {
      runInAction(() => {
        this.applyDescriptor(descriptor);
        this.override = override;
      });
    }
  }

  editWithoutAutosave<T>(edit: () => T): T {
    this.disableReaction();
    try {
      return runInAction(edit);
    } finally {
      this.enableReaction();
    }
  }

  applyDescriptor(descriptor: Partial<PSColorDescriptor>) {
    this.style = { value: descriptor.type ?? PSColorType.Constant };
    this.color = descriptor.color !== undefined
      ? { value: [[...descriptor.color[0]], [...descriptor.color[1]]] }
      : { value: [[1, 1, 1, 1], [1, 1, 1, 1]] };
    this.gradients = descriptor.gradients !== undefined
      ? [
        Gradient.fromDescriptor(descriptor.gradients[0], this),
        Gradient.fromDescriptor(descriptor.gradients[1], this),
      ]
      : [
        new Gradient(this),
        new Gradient(this),
      ];
  }

  toDescriptor(overridesOnly: boolean): PSColorDescriptor | undefined {
    if (!overridesOnly || this.override) {
      return ({
        type: this.style,
        color: [this.color[0].slice(), this.color[1].slice()],
        gradients: [this.gradients[0].toDescriptor(), this.gradients[1].toDescriptor()],
      })
    }
  }
}

export default PSColor;
