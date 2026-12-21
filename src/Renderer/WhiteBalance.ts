import { mat3, vec3 } from 'wgpu-matrix';
import { temperatureRGB } from './Photometry.ts';

// Column-major linear sRGB -> XYZ -> Bradford cone responses.
const rgbToCone = mat3.multiply(
  mat3.create(0.8951, -0.7502, 0.0389, 0.2664, 1.7135, -0.0685, -0.1614, 0.0367, 1.0296),
  mat3.create(0.4124564, 0.2126729, 0.0193339, 0.3575761, 0.7151522, 0.119192,
    0.1804375, 0.072175, 0.9503041),
);
const coneToRGB = mat3.inverse(rgbToCone);
const d65 = vec3.transformMat3([1, 1, 1], rgbToCone);
const planck6500 = [0, 0, 0];
temperatureRGB(6500, planck6500);

// One per composite. WGSL mat3x3f and wgpu-matrix both pad columns to 16 bytes.
export class WhiteBalance {
  readonly matrix = mat3.identity();
  private readonly white = [0, 0, 0];
  private readonly cone = vec3.create();
  private kelvin = 6500;
  private tint = 0;

  update(kelvin: number, tint: number) {
    if (kelvin === this.kelvin && tint === this.tint) return false;
    this.kelvin = kelvin;
    this.tint = tint;
    const { white, cone, matrix } = this;
    if (kelvin === 6500 && tint === 0) {
      mat3.identity(matrix);
      return true;
    }

    temperatureRGB(kelvin, white);
    // Keep the physical light model through 4000 K. Smoothly shift its
    // daylight end so the 6500 K camera reference is exactly D65.
    const t = Math.max(0, Math.min(1, (kelvin - 4000) / 2500));
    const weight = t * t * (3 - 2 * t);
    for (let i = 0; i < 3; i++) white[i] += weight * (1 - planck6500[i]);
    // A greener source white produces a magenta correction. Keep unit luminance.
    white[1] *= 2 ** (tint / 200);
    const y = 0.2126 * white[0] + 0.7152 * white[1] + 0.0722 * white[2];
    vec3.transformMat3(white, rgbToCone, cone);
    for (let row = 0; row < 3; row++) {
      const gain = y * d65[row] / cone[row];
      for (let i = row; i < 12; i += 4) matrix[i] = gain * rgbToCone[i];
    }
    mat3.multiply(coneToRGB, matrix, matrix);
    return true;
  }
}
