export type PSModuleDescriptor = {
  enabled?: boolean
}

export enum RenderMode {
  Billboard = 'Billboard',
  HorizontalBillboard = 'Horizontal Billboard',
  VerticalBillboard = 'Vertical Billboard',
  StretchedBillboard = 'Stretched Billboard',
  Mesh = 'Mesh',
}

export enum RenderAlignment {
  View = 'View',
  Local = 'Local',
  World = 'World',
}

export type RendererDescriptor = PSModuleDescriptor & {
  mode?: RenderMode,
  materialId?: number,
  meshId?: number,
  renderAlignment?: RenderAlignment,
}

export type AlphaGradientKey = {
  id: number,
  position: number,
  value: number,
}

export type ColorGradientKey = {
  id: number,
  position: number,
  value: number[],
}

export type GradientDescriptor = {
  alphaKeys: AlphaGradientKey[],
  colorKeys: ColorGradientKey[]
}

export enum PSValueType {
  Constant = 'Constant',
  Random = 'Random',
  Curve = 'Curve',
  RandomeCurve = 'RandomCurve',
}

export enum PSColorType {
  Constant = 'Constant',
  Random = 'Random',
  Gradient = 'Gradient',
  RandomGradient = 'RandomGradient',
}

export type PSColorDescriptor = {
  type: PSColorType,
  color: [number[], number[]],
  gradients: [GradientDescriptor, GradientDescriptor],
}

export type PSCurvePoint = {
  id: number,
  x: number,
  y: number,
  leftCtrl: {
    x: number,
    y: number,
  },
  rightCtrl: {
    x: number,
    y: number,
  }
}

export type PSCurveDescriptor = {
  points: PSCurvePoint[],
}

export type PSValueDescriptor = {
  type?: PSValueType,
  value?: [number, number],
  curve?: [PSCurveDescriptor, PSCurveDescriptor],
  curveRange?: [number, number],
}

export const PARTICLE_VALUE_DEFAULTS: Record<'lifetime' | 'startSpeed' | 'gravityModifier', PSValueDescriptor> = {
  lifetime: { type: PSValueType.Constant, value: [5, 5] },
  startSpeed: {},
  gravityModifier: { type: PSValueType.Constant, value: [0, 0] },
};

export type PSValue3DDescriptor = {
  separateAxes: boolean,
  type: PSValueType,
  values: [PSValueDescriptor, PSValueDescriptor, PSValueDescriptor]
}

export const PARTICLE_VALUE_3D_DEFAULT: PSValue3DDescriptor = {
  separateAxes: false,
  type: PSValueType.Constant,
  values: [{ value: [1, 1] }, { value: [1, 1] }, { value: [1, 1] }],
};

export const isPSValue3DDescriptor = (r: unknown): r is PSValue3DDescriptor => (
  (r as PSValue3DDescriptor)?.separateAxes !== undefined
)

export const isPSValue = (r: unknown): r is PSValueDescriptor => (
  (r as PSValueDescriptor)?.type !== undefined
  && (r as PSValueDescriptor)?.value !== undefined
  && (r as PSValueDescriptor)?.curve !== undefined
);

export type LifetimeColorDescriptor = PSModuleDescriptor & {
  color?: PSColorDescriptor,
}

export type LifetimeSizeDescriptor = PSModuleDescriptor & {
  size?: PSValueDescriptor | PSValue3DDescriptor,
}

export type LifetimeRotationDescriptor = PSModuleDescriptor & {
  angularVelocity?: PSValue3DDescriptor,
}

export type LifetimeVelocityDescriptor = PSModuleDescriptor & {
  speedModifier?: PSValueDescriptor,
}

export type CollisionDescriptor = PSModuleDescriptor & {
  bounce?: number,
  dampen?: number,
}

// Shared by the Inspector and simulation. Older scenes can contain invalid rows.
export const burstValidators = {
  time: (value: number) => Number.isFinite(value) && value >= 0,
  cycles: (value: number) => Number.isSafeInteger(value) && value >= 0,
  interval: (value: number) => Number.isFinite(value) && value > 0,
  probability: (value: number) => Number.isFinite(value) && value >= 0 && value <= 1,
} as const;

export type BurstDescriptor = {
  time: number,
  count: PSValueDescriptor | undefined,
  cycles: number,
  interval?: number,
  probability: number,
};

export type EmissionsDescriptor = PSModuleDescriptor & {
  rate?: number,
  bursts?: BurstDescriptor[],
}

export enum SpaceType {
  Local = 'Local',
  World = 'World',
}

export enum ShapeType {
  Cone = 'Cone',
  Sphere = 'Sphere',
  Hemisphere = 'Hemisphere',
  Box = 'Box',
}

export const SHAPE_DEFAULTS = {
  enabled: true,
  type: ShapeType.Cone,
  cone: { angle: 25, originRadius: 1 },
  sphereRadius: 1,
} as const;

export type ConeDescriptor = {
  angle?: number;
  originRadius?: number;
}

export type SphereDescriptor = {
  radius?: number;
  hemisphere?: boolean;
}

export type ShapeDescriptor = {
  enabled?: boolean,
  type?: ShapeType,
  cone?: ConeDescriptor,
  sphere?: SphereDescriptor,
  hemisphere?: SphereDescriptor,
}

export type ParticleSystemPropsDescriptor = {
  duration?: number,
  startDelay?: number,
  loop?: boolean,
  maxPoints?: number,

  emissions?: EmissionsDescriptor,

  lifetime?: PSValueDescriptor,

  shape?: ShapeDescriptor,

  startSpeed?: PSValueDescriptor,

  startSize?: PSValue3DDescriptor,

  startRotation?: PSValue3DDescriptor,

  space?: SpaceType,

  lifetimeSize?: LifetimeSizeDescriptor,

  lifetimeRotation?: LifetimeRotationDescriptor,

  lifetimeVelocity?: LifetimeVelocityDescriptor,

  startColor?: PSColorDescriptor,

  lifetimeColor?: LifetimeColorDescriptor,

  gravityModifier?: PSValueDescriptor,

  collision?: CollisionDescriptor,

  renderer?: RendererDescriptor,
}

export const PARTICLE_SYSTEM_DEFAULTS = {
  duration: 5,
  startDelay: 0,
  loop: true,
  maxPoints: 50,
  space: SpaceType.Local,
  rendererEnabled: true,
} as const;
