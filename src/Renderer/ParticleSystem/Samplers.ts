import type { ParticlePatch, ParticleValues } from '../../Properties/Particles';
import {
  PSColorType, PSValueType, type GradientDescriptor, type PSColorDescriptor,
  type PSCurveDescriptor, type PSValue3DDescriptor, type PSValueDescriptor,
} from './Types';

type Random = () => number;
type Scalar = (t: number, random: Random) => number;
type Output = { [index: number]: number };
type SampleInto = (t: number, random: Random, out: Output) => void;

function mix(a: number, b: number, t: number) {
  return (b - a) * t + a;
}

// Authored curves already have ordered endpoints. Sparse runtime replacements
// need the same endpoint values and duplicate handling as PSCurve.sanitize.
function orderedPoints(curve: PSCurveDescriptor) {
  const source = curve.points;
  if (source[0].x === 0 && source[source.length - 1].x === 1
    && source.every((p, i) => !i || p.x > source[i - 1].x)) return source;
  const points = curve.points.slice().sort((a, b) => a.x - b.x);
  while (points.length > 1 && points[1].x === 0) points.shift();
  while (points.length > 1 && points[points.length - 2].x === 1) points.pop();
  const first = points[0];
  const last = points[points.length - 1];
  if (first.x !== 0) points.unshift({ ...first, x: 0, rightCtrl: { x: 0.1, y: 0 } });
  if (last.x !== 1) points.push({ ...last, x: 1, leftCtrl: { x: -0.1, y: 0 } });

  return points;
}

function prepareCurve(curve?: PSCurveDescriptor) {
  if (!curve) return () => 1;
  const points = orderedPoints(curve);
  return (t: number) => {
    if (t <= points[0].x) return points[0].y;
    for (let i = 1; i < points.length; ++i) {
      const b = points[i];
      if (t > b.x) continue;
      const a = points[i - 1];
      const u = (t - a.x) / (b.x - a.x);
      const v = 1 - u;
      return v ** 3 * a.y + 3 * v ** 2 * u * (a.y + a.rightCtrl.y)
        + 3 * v * u * u * (b.y + b.leftCtrl.y) + u * u * u * b.y;
    }
    return 1;
  };
}

export function prepareScalar(field: PSValueDescriptor = {}, type = field.type ?? PSValueType.Constant): Scalar {
  const [low, high] = field.value ?? [1, 1];
  if (type === PSValueType.Constant) return () => low;
  if (type === PSValueType.Random) return (_, random) => mix(low, high, random());
  const [min, max] = field.curveRange ?? [0, 1];
  const a = prepareCurve(field.curve?.[0]);
  if (type === PSValueType.Curve) return t => mix(min, max, a(t));
  const b = prepareCurve(field.curve?.[1]);
  return (t, random) => mix(min, max, mix(a(t), b(t), random()));
}

export function prepareVector(field: PSValue3DDescriptor): SampleInto {
  const x = prepareScalar(field.values[0], field.type);
  if (!field.separateAxes) return (t, random, out) => {
    out[0] = out[1] = out[2] = x(t, random);
  };
  const y = prepareScalar(field.values[1], field.type);
  const z = prepareScalar(field.values[2], field.type);
  return (t, random, out) => {
    out[0] = x(t, random);
    out[1] = y(t, random);
    out[2] = z(t, random);
  };
}

// RGB and opacity can have different key times. Each channel falls back to
// white or opaque independently beyond the last key.
function gradient({ colorKeys, alphaKeys }: GradientDescriptor, t: number, out: Output) {
  out[0] = out[1] = out[2] = out[3] = 1;
  for (let i = 0; i < colorKeys.length; i++) {
    const b = colorKeys[i];
    if (t > b.position) continue;
    const a = colorKeys[i - 1];
    const u = a ? (t - a.position) / (b.position - a.position) : 0;
    for (let j = 0; j < 3; j++) out[j] = a ? mix(a.value[j], b.value[j], u) : b.value[j];
    break;
  }
  for (let i = 0; i < alphaKeys.length; i++) {
    const b = alphaKeys[i];
    if (t > b.position) continue;
    const a = alphaKeys[i - 1];
    out[3] = a ? mix(a.value, b.value, (t - a.position) / (b.position - a.position)) : b.value;
    break;
  }
}

export function prepareColor({ type, color, gradients }: PSColorDescriptor): SampleInto {
  switch (type) {
    case PSColorType.Constant:
      return (_, __, out) => {
        for (let i = 0; i < 4; i++) out[i] = color[0][i];
      };
    case PSColorType.Random:
      return (_, random, out) => {
        const r = random();
        for (let i = 0; i < 4; i++) out[i] = mix(color[0][i], color[1][i], r);
      };
    case PSColorType.Gradient:
      return (t, _, out) => gradient(gradients[0], t, out);
    case PSColorType.RandomGradient: {
      // Keep full precision until the final write to a possible Float32Array.
      const a = [0, 0, 0, 0];
      const b = [0, 0, 0, 0];
      return (t, random, out) => {
        gradient(gradients[0], t, a);
        gradient(gradients[1], t, b);
        const r = random();
        for (let i = 0; i < 4; i++) out[i] = mix(a[i], b[i], r);
      };
    }
  }
}

function prepareBursts(rows: ParticleValues['emissions']['bursts']) {
  return rows.map(({ count, interval = 1, ...schedule }) => ({
    ...schedule, interval, count: prepareScalar(count),
  }));
}

// Only replacements rebuild samplers. A change to a module flag preserves
// its distribution, as do changes to unrelated fields in the same snapshot.
export default class ParticleSamplers {
  lifetime!: Scalar;
  startSpeed!: Scalar;
  startSize!: SampleInto;
  startRotation!: SampleInto;
  startColor!: SampleInto;
  gravityModifier!: Scalar;
  angularVelocity!: SampleInto;
  speedModifier!: Scalar;
  color!: SampleInto;
  size!: SampleInto;
  bursts!: ReturnType<typeof prepareBursts>;

  constructor(values: ParticleValues) {
    this.update(values);
  }

  update(patch: ParticlePatch) {
    if (patch.lifetime) this.lifetime = prepareScalar(patch.lifetime);
    if (patch.startSpeed) this.startSpeed = prepareScalar(patch.startSpeed);
    if (patch.startSize) this.startSize = prepareVector(patch.startSize);
    if (patch.startRotation) this.startRotation = prepareVector(patch.startRotation);
    if (patch.startColor) this.startColor = prepareColor(patch.startColor);
    if (patch.gravityModifier) this.gravityModifier = prepareScalar(patch.gravityModifier);
    if (patch.lifetimeRotation?.angularVelocity) {
      this.angularVelocity = prepareVector(patch.lifetimeRotation.angularVelocity);
    }
    if (patch.lifetimeVelocity?.speedModifier) this.speedModifier = prepareScalar(patch.lifetimeVelocity.speedModifier);
    if (patch.lifetimeColor?.color) this.color = prepareColor(patch.lifetimeColor.color);
    if (patch.lifetimeSize?.size) this.size = prepareVector(patch.lifetimeSize.size);
    if (patch.emissions?.bursts) this.bursts = prepareBursts(patch.emissions.bursts);
  }
}
