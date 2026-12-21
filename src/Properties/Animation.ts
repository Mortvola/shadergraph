import type { LightPropsInterface, TransformPropsInterface } from '../Renderer/Types';
import type { ParticleSystemPropsInterface } from '../Renderer/ParticleSystem/ParticleSystemPropsInterface';
import type { SceneObjectComponents } from '../Scene/Types/Types';

// Shared by field schemas and headless clip tools. No renderer or editor initialization.
type Owners = {
  Transform: TransformPropsInterface,
  Cube: SceneObjectComponents['Cube'],
  Mesh: SceneObjectComponents['Mesh'],
  Light: LightPropsInterface,
  Camera: { colorPipeline: { get(): string } } & Record<'exposureEV' | 'whiteBalanceK' | 'tint', { get(): number }>,
  ParticleSystem: ParticleSystemPropsInterface,
};
export type Component = keyof Owners;
const scalar: readonly string[] = ['Value'];
const xyz = ['X', 'Y', 'Z'];
const toggle = { labels: ['On'], discrete: true, min: 0, max: 1, base: 1 };
const nonnegative = { min: 0 };
const defaults = { labels: scalar, discrete: false, min: -Infinity, max: Infinity, base: 0 };

function channels<C extends Component>(component: C) {
  return <const I extends string>(id: I, label: string, read: (owner: Owners[C]) => readonly number[] | undefined,
    options?: Partial<typeof defaults>) => {
    const metadata = { ...defaults, ...options };
    Object.freeze(metadata.labels);
    return Object.freeze({ component, label, ...metadata, id, read });
  };
}

const transform = channels('Transform');
const cube = channels('Cube');
const camera = channels('Camera');
export const cameraAnimation = Object.freeze({
  exposureEV: camera('exposureEV', 'Exposure (EV)',
    c => c.colorPipeline.get() === 'Linear HDR' ? [c.exposureEV.get()] : undefined, { min: -16, max: 16 }),
  whiteBalanceK: camera('whiteBalanceK', 'White Balance (K)',
    c => c.colorPipeline.get() === 'Linear HDR' ? [c.whiteBalanceK.get()] : undefined,
    { min: 2000, max: 12000, base: 6500 }),
  tint: camera('tint', 'Tint',
    c => c.colorPipeline.get() === 'Linear HDR' ? [c.tint.get()] : undefined, { min: -100, max: 100 }),
});
const light = channels('Light');
const particle = channels('ParticleSystem');

// Clip defaults and constraints are independent of the defaults used to create a component.
export const transformAnimation = Object.freeze({
  translate: transform('translate', 'Position', t => Array.from(t.translate.get()), { labels: xyz }),
  rotate: transform('rotate', 'Rotation', t => Array.from(t.rotate.get()), { labels: xyz }),
  scale: transform('scale', 'Scale', t => Array.from(t.scale.get()), { labels: xyz, base: 1 }),
  enabled: transform('enabled', 'Object active', t => [Number(t.enabled.get())], toggle),
});

export const physicalDomains = {
  luminousFlux: { min: 0, max: 1e8, base: 800 },
  illuminance: { min: 0, max: 1e8, base: 100 },
  sourceRadius: { min: 0, max: 1e6, base: 0.05 },
  temperatureK: { min: 1000, max: 40000, base: 6500 },
} as const;

const legacyPoint = (l: LightPropsInterface) => l.lightingMode !== 'Physical' && l.lightType === 'point';
const local = (l: LightPropsInterface) => l.lightingMode === 'Physical' && l.lightType !== 'directional';
export const lightAnimation = Object.freeze({
  color: light('color', 'Color', l => l.color.slice(0, 3), { labels: ['R', 'G', 'B'], min: 0, base: 1 }),
  spotRange: light('spotRange', 'Spot range', l => l.lightType === 'spot' ? [l.spotRange] : undefined,
    { min: 0.1, base: 10 }),
  spotInnerAngle: light('spotInnerAngle', 'Inner angle', l => l.lightType === 'spot' ? [l.spotInnerAngle] : undefined,
    { min: 0, max: 179, base: 30 }),
  spotOuterAngle: light('spotOuterAngle', 'Outer angle', l => l.lightType === 'spot' ? [l.spotOuterAngle] : undefined,
    { min: 1, max: 179, base: 60 }),
  constant: light('constant', 'Constant', l => legacyPoint(l) ? [l.constant] : undefined, { min: 0, base: 1 }),
  linear: light('linear', 'Linear', l => legacyPoint(l) ? [l.linear] : undefined, nonnegative),
  quadratic: light('quadratic', 'Quadratic', l => legacyPoint(l) ? [l.quadratic] : undefined, nonnegative),
  luminousFlux: light('luminousFlux', 'Luminous flux (lm)', l => local(l) ? [l.luminousFlux] : undefined,
    physicalDomains.luminousFlux),
  illuminance: light('illuminance', 'Illuminance (lx)',
    l => l.lightingMode === 'Physical' && l.lightType === 'directional' ? [l.illuminance] : undefined,
    physicalDomains.illuminance),
  sourceRadius: light('sourceRadius', 'Source radius (m)', l => local(l) ? [l.sourceRadius] : undefined,
    physicalDomains.sourceRadius),
  temperatureK: light('temperatureK', 'Temperature (K)',
    l => l.lightingMode === 'Physical' && l.useTemperature ? [l.temperatureK] : undefined,
    physicalDomains.temperatureK),
});

// Reading a distribution must never sample a random value or replace a curve.
function constant(field: ParticleSystemPropsInterface['startSpeed']) {
  return field.valueType === 'Constant' ? [field.value[0]] : undefined;
}

export const particleAnimation = Object.freeze({
  rate: particle('emissionRate', 'Emission rate', p => [p.emissions.rate.get()], nonnegative),
  startSpeed: particle('startSpeed', 'Start speed', p => constant(p.startSpeed)),
  lifetime: particle('lifetime', 'Lifetime', p => constant(p.lifetime), nonnegative),
  gravityModifier: particle('gravityModifier', 'Gravity', p => constant(p.gravityModifier)),
});

// These controls exist only in an animation pose. They have no serialized component field.
const cubes = [cube('cubeEnabled', 'Cube active', () => [1], toggle)];
const lightEnabled = light('lightEnabled', 'Light active', () => [1], toggle);
const intensity = light('intensity', 'Intensity', () => [1], { min: 0, base: 1 });
const particleEnabled = particle('particleEnabled', 'Particles active', () => [1], toggle);

const transforms = Object.values(transformAnimation);
const lights = [lightEnabled, intensity, ...Object.values(lightAnimation)];
const particles = [particleEnabled, ...Object.values(particleAnimation)];
const cameras = Object.values(cameraAnimation);
const definitions = [...transforms, ...cubes, ...lights, ...particles, ...cameras];
type Definition = typeof definitions[number];
type Registry = { [D in Definition as D['id']]: D };
export const registry = Object.freeze(Object.fromEntries(definitions.map(d => [d.id, d])) as Registry);
if (Object.keys(registry).length !== definitions.length) throw new Error('Duplicate animation property ID');

type Values = Partial<Record<keyof Registry, readonly number[]>>;

// Called by binding discovery only. Read each component once and skip unavailable channels.
function readGroup<T>(owner: T | undefined, fields: readonly {
  id: keyof Registry, read: (owner: T) => readonly number[] | undefined,
}[], values: Values) {
  if (!owner) return;
  for (const field of fields) {
    const value = field.read(owner);
    if (value) values[field.id] = value;
  }
}

export function readChannels(components: SceneObjectComponents, values: Values) {
  readGroup(components.Transform as TransformPropsInterface, transforms, values);
  readGroup(components.Cube, cubes, values);
  readGroup(components.Camera as Owners['Camera'], cameras, values);
  readGroup(components.Light as LightPropsInterface, lights, values);
  readGroup(components.ParticleSystem as ParticleSystemPropsInterface, particles, values);
}

export function animated<D extends Definition>(animation: D) {
  return { scriptReadable: true, scriptWritable: true, animatable: true, animation } as const;
}
