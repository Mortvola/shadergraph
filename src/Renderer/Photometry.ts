import type { LightPropsInterface } from './Types';

// Reference for the linear incident-light input to both material models.
export const luxPerUnit = 100;
// At the maximum flux, a 1° cone, 1 cm near limit and unit-luminance
// temperature still leave headroom for the BRDF and summing all light slots.
export const maxPhysicalTint = 1e12;

// Kang et al. (2002) Planckian xy fit. Extend the ends of the fit by
// interpolation in reciprocal temperature to the 1000 K and 40000 K locus.
export function temperatureRGB(kelvin: number, out: number[]) {
  const k = Math.max(1667, Math.min(25000, kelvin));
  const t = 1000 / k;
  let x = k <= 4000
    ? ((-0.2661239 * t - 0.2343589) * t + 0.8776956) * t + 0.17991
    : ((-3.0258469 * t + 2.1070379) * t + 0.2226347) * t + 0.24039;
  let y = k <= 2222 ? ((-1.1063814 * x - 1.3481102) * x + 2.18555832) * x - 0.20219683
    : k <= 4000 ? ((-0.9549476 * x - 1.37418593) * x + 2.09137015) * x - 0.16748867
      : ((3.081758 * x - 5.8733867) * x + 3.75112997) * x - 0.37001483;
  if (kelvin !== k) {
    const cold = kelvin > k;
    const f = (1 / kelvin - 1 / k) / (1 / (cold ? 40000 : 1000) - 1 / k);
    x += f * ((cold ? 0.2472 : 0.65275) - x);
    y += f * ((cold ? 0.2449 : 0.34446) - y);
  }
  const X = x / y, Z = (1 - x - y) / y;
  const r = Math.max(0, 3.2406 * X - 1.5372 - 0.4986 * Z);
  const g = Math.max(0, -0.9689 * X + 1.8758 + 0.0415 * Z);
  const b = Math.max(0, 0.0557 * X - 0.204 + 1.057 * Z);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  out[0] = r / luminance;
  out[1] = g / luminance;
  out[2] = b / luminance;
}

// One cache per drawable, shared by all views. Animated arrays mutate in place.
export class Photometry {
  private inner = -1;
  private outer = -1;
  private solidAngle = 0;
  private kelvin = -1;
  private white = [1, 1, 1];
  private tint = [0, 0, 0, 1];
  private scaled = [0, 0, 0, 1];
  private output = -1;
  private angle = -1;
  private radius = -1;
  color: readonly number[] = this.scaled;
  innerCosine = 0;
  outerCosine = 0;
  radiusSquared = 0;

  update(p: LightPropsInterface, rgba: readonly number[]) {
    if (p.lightType === 'spot') {
      const outer = p.spotOuterAngle, inner = Math.min(p.spotInnerAngle, outer);
      if (this.inner !== inner || this.outer !== outer) {
        this.inner = inner;
        this.outer = outer;
        this.innerCosine = Math.cos(inner * Math.PI / 360);
        this.outerCosine = Math.cos(outer * Math.PI / 360);
        this.solidAngle = Math.PI * (2 - this.innerCosine - this.outerCosine);
      }
    }
    if (p.lightingMode !== 'Physical') {
      this.radiusSquared = 0;
      this.radius = -1;
      this.color = rgba;
      return this;
    }
    this.color = this.scaled;
    if (this.radius !== p.sourceRadius) {
      this.radius = p.sourceRadius;
      this.radiusSquared = Math.max(this.radius, 0.01) ** 2;
    }
    const k = p.useTemperature ? p.temperatureK : 0;
    const output = p.lightType === 'directional' ? p.illuminance : p.luminousFlux;
    const angle = p.lightType === 'directional' ? 1 : p.lightType === 'spot' ? this.solidAngle : 4 * Math.PI;
    const { tint, scaled, white } = this;
    if (k === this.kelvin && output === this.output && angle === this.angle
      && rgba[0] === tint[0] && rgba[1] === tint[1]
      && rgba[2] === tint[2] && rgba[3] === tint[3]) return this;
    // Extreme legacy clip multipliers must never poison this or subsequent views.
    if (output) {
      for (let i = 0; i < 3; i++) if (!(Math.abs(rgba[i]) <= maxPhysicalTint)) return this;
    }
    if (this.kelvin !== k) {
      if (k) temperatureRGB(k, white);
      else white.fill(1);
      this.kelvin = k;
    }
    this.output = output;
    this.angle = angle;
    const scale = output / (angle * luxPerUnit);
    for (let i = 0; i < 3; i++) {
      tint[i] = rgba[i];
      scaled[i] = output ? rgba[i] * white[i] * scale : 0;
    }
    scaled[3] = tint[3] = rgba[3];
    return this;
  }
}
