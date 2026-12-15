// One per expanded emitter. No editor dependencies or write notifications.
export default class ParticleRuntime {
  private rate: number;
  private variable = false;

  constructor(rate: number, public emissionsEnabled = true) {
    this.rate = rate;
  }

  get emissionRate() {
    return this.rate;
  }

  set emissionRate(value: number) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('Invalid emission rate');
    this.rate = value;
    this.variable = true;
  }

  get variableRate() {
    return this.variable;
  }

  reset(rate: number) {
    this.rate = rate;
    this.variable = false;
  }
}
