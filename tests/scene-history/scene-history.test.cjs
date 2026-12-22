const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const vm = require('node:vm');
const mobx = require('mobx');
const ts = require('typescript');

const { HISTORY_TEST_ORIGIN: origin, GAME_SERVER_DIR: serverRepo } = process.env;
assert.ok(origin && serverRepo, 'Run this test with npm run test:scene-history.');
const { Client } = createRequire(join(serverRepo, 'package.json'))('pg');

// Load the production history and tree classes without starting the WebGPU renderer.
function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, Error, TypeError, RangeError, setTimeout, clearTimeout, queueMicrotask: globalThis.queueMicrotask,
    require: (id) => id === 'mobx' ? mobx : imports[id] ?? {},
  }, { filename: file });
  return exports;
}

async function request(method, path, payload, headers = {}) {
  const response = await fetch(origin + path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await response.text();
  const data = text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
  return {
    ok: response.ok,
    status: response.status,
    body: async () => data,
    errorMessage: async (fallback) => data?.message ?? (`HTTP ${response.status}: ${fallback}`),
  };
}

async function expectSuccess(pending) {
  const result = await pending;
  assert.ok(result.ok, await result.errorMessage('Expected a successful response.'));
  return result.body();
}

const Http = { default: Object.fromEntries(['post', 'patch', 'get', 'delete', 'put'].map((method) =>
  [method, (path, payload) => request(method.toUpperCase(), path, payload)])) };
const rendererTypes = {
  ComponentType: { Self: 'name', Transform: 'Transform', ParticleSystem: 'ParticleSystem', Light: 'Light', Cube: 'Cube',
    Mesh: 'Mesh', AnimationPlayer: 'AnimationPlayer', Camera: 'Camera', ReflectionProbe: 'ReflectionProbe' },
};
const photometry = load('src/Renderer/Photometry.ts');
const Light = load('src/Renderer/Drawables/Light.ts', {
  '../Photometry': photometry,
  './Component': { default: class { constructor(type) { this.type = type; } } },
  '../Types': rendererTypes,
  'wgpu-matrix': require('wgpu-matrix'),
});
const matrix = require('wgpu-matrix');
const renderNodes = load('src/Renderer/Drawables/SceneNodes/RenderNode.ts', {
  'wgpu-matrix': matrix, '../../Math': load('src/Renderer/Math.ts', { 'wgpu-matrix': matrix }),
  './utils': load('src/Renderer/Drawables/SceneNodes/utils.ts'),
});
const SceneGraph = load('src/Renderer/Drawables/SceneNodes/SceneGraph.ts', {
  './RenderNode': renderNodes, '../../Types': rendererTypes,
}).default;
const materialRuntime = load('src/Renderer/Materials/MaterialRuntime.ts');
const particleTypes = load('src/Renderer/ParticleSystem/Types.ts');
const emitterModule = load('src/Renderer/ParticleSystem/Emitter.ts', {
  './Types': particleTypes, 'wgpu-matrix': matrix, '../Math': load('src/Renderer/Math.ts', { 'wgpu-matrix': matrix }),
});
const samplers = load('src/Renderer/ParticleSystem/Samplers.ts', { './Types': particleTypes });
const particleBatches = {
  async prepareBatch(drawable, materialId) {
    return () => ({ drawable, materialId, color: [] });
  },
};
const particleModels = { async getModel() {} };
class ParticleMesh {
  constructor(id) { this.id = id; }
  separateBatch() { return new ParticleMesh(this.id); }
  dispose() { this.disposed = true; }
}
const particleResources = load('src/Renderer/ParticleSystem/ParticleResources.ts', {
  '../Drawables/Billboard': { default: class Billboard {
    dispose() {
      assert.ok(!this.disposed, 'Billboard disposed twice');
      this.disposed = true;
    }
  } },
  '../Drawables/DrawableComponent': { default: particleBatches },
  '../Drawables/Mesh': { default: ParticleMesh },
  '../Drawables/SceneNodes/RenderNode': renderNodes,
  '../Drawables/SceneNodes/utils': load('src/Renderer/Drawables/SceneNodes/utils.ts'),
  '../Models/ModelManager': { modelManager: particleModels },
});
function sampleVector(field, time, random = Math.random) {
  const result = [];
  samplers.prepareVector(field.toDescriptor(false))(time, random, result);
  return result;
}

const particleSystemModule = load('src/Renderer/ParticleSystem/ParticleSystem.ts', {
  'wgpu-matrix': matrix,
  '../Math': load('src/Renderer/Math.ts', { 'wgpu-matrix': matrix }),
  '../Drawables/Component': { default: class { constructor(type) { this.type = type; } } },
  '../Drawables/SceneNodes/RenderNode': renderNodes,
  '../Types': rendererTypes,
  './Types': particleTypes,
  './Particle': load('src/Renderer/ParticleSystem/Particle.ts'),
  './ParticleResources': particleResources,
  './ParticleOrientation': load('src/Renderer/ParticleSystem/ParticleOrientation.ts', {
    'wgpu-matrix': matrix, './Types': particleTypes,
  }),
});
const ParticleSystem = particleSystemModule.default;
const animationFields = load('src/Properties/Animation.ts');
const particleSchema = load('src/Properties/Particles.ts', {
  './Animation': animationFields,
  './Schema': load('src/Properties/Schema.ts'), '../Renderer/ParticleSystem/Types': particleTypes,
});
const boxDefinition = load('src/Renderer/Drawables/Shapes/BoxDefinition.ts');
const revolution = load('src/Renderer/Drawables/Shapes/revolve.ts');
const cylinderModule = load('src/Renderer/Drawables/Shapes/cylinder.ts', {
  './revolve': revolution, './BoxDefinition': boxDefinition,
});
const sphereModule = load('src/Renderer/Drawables/Shapes/sphere.ts', { './revolve': revolution });
const capsuleModule = load('src/Renderer/Drawables/Shapes/capsule.ts', { './sphere': sphereModule, './revolve': revolution });
const lathe = load('src/Renderer/Drawables/Shapes/LatheDefinition.ts', { './revolve': revolution });
const outlineModule = load('src/Renderer/Drawables/Shapes/OutlineDefinition.ts');
const extrusionModule = load('src/Renderer/Drawables/Shapes/ExtrusionDefinition.ts', {
  './OutlineDefinition.ts': outlineModule,
  './sampleOutline.ts': load('src/Renderer/Drawables/Shapes/sampleOutline.ts', { './OutlineDefinition.ts': outlineModule }),
});
const sweepModule = load('src/Renderer/Drawables/Shapes/SweepDefinition.ts', {
  './OutlineDefinition.ts': outlineModule, './ExtrusionDefinition.ts': extrusionModule,
});
let profileKeyCount = 0;
const definitions = load('src/Renderer/Drawables/Shapes/ShapeDefinitions.ts', {
  './ExtrusionDefinition': extrusionModule, './SweepDefinition': sweepModule,
  './LatheDefinition': { ...lathe, latheIdentity(input) {
    profileKeyCount++;
    return lathe.latheIdentity(input);
  } },
  './lathe': load('src/Renderer/Drawables/Shapes/lathe.ts', { './revolve': revolution, './LatheDefinition': lathe }),
  './sphere': sphereModule, './capsule': capsuleModule,
  './box': boxDefinition, './cylinder': cylinderModule,
  './cone': load('src/Renderer/Drawables/Shapes/cone.ts', { './revolve': revolution }),
});
// Exercise a shared parameter with a different default from Box and Cylinder.
const testPlate = definitions.defineShape('testPlate', { height: 0.125 }, input => {
  if (!(input.height > 0)) throw new RangeError('Invalid height');
  return input;
}, input => input.height);
const shapeRegistry = load('src/Renderer/Drawables/Shapes/ShapeRegistry.ts', {
  './ShapeDefinitions': { shapes: { ...definitions.shapes, testPlate } },
});
const meshSchema = load('src/Properties/Mesh.ts', {
  '../Renderer/Drawables/Shapes/OutlineDefinition': outlineModule,
  '../Renderer/Drawables/Shapes/SweepDefinition': sweepModule,
  '../Renderer/Drawables/Shapes/ExtrusionDefinition': extrusionModule,
  '../Renderer/Drawables/Shapes/LatheDefinition': lathe,
  '../Renderer/Drawables/Shapes/revolve': revolution,
  '../Renderer/Drawables/Shapes/sphere': sphereModule,
  '../Renderer/Drawables/Shapes/capsule': capsuleModule,
  '../Renderer/Drawables/Shapes/ShapeRegistry': shapeRegistry,
  './Schema': load('src/Properties/Schema.ts'), '../Renderer/Drawables/Shapes/BoxDefinition': boxDefinition,
});
const inheritance = load('src/Properties/Inheritance.ts', {
  '../Renderer/Types': rendererTypes, './Particles': particleSchema, './Mesh': meshSchema,
});
function geometryLease({ width, height, depth } = boxDefinition.defaultBoxDefinition) {
  const max = [width / 2, height / 2, depth / 2];
  return { batch: { mesh: { bounds: { min: max.map(v => -v), max } } }, release() {} };
}
const cubeGeometry = { acquireCube: () => geometryLease(), acquireMesh: geometry => geometryLease(geometry) };
const cubeDrawables = { create: async (drawable, material) => ({ mesh: drawable.mesh, material }) };
const materialFields = load('src/Animation/Material.ts');
const cubeTint = 'material:Cube:4:color:legacy_tint';
const particleTint = 'material:ParticleSystem:4:color:legacy_tint';
const sceneMaterials = {
  resolveParameters(id, runtime) { this.animatedValues(runtime.slot, id, runtime); },
  animatedValues: (slot, id, runtime) => id && materialFields.materialValues(slot, 4, {
    properties: id === 3 ? [] : [{ name: 'tint', dataType: 'color', value: [id, 0, 0, 1] }],
  }, [], runtime),
};
const SceneNode = load('src/Scene/Types/SceneNode.ts', {
  '../../Properties/Inheritance': inheritance,
  '../../Http/src': Http,
  '../../Renderer/Types': rendererTypes,
  '../../Renderer/ParticleSystem/ParticleSystem': particleSystemModule,
  '../../Renderer/Drawables/Light': Light,
  '../../Renderer/MeshBinding': load('src/Renderer/MeshBinding.ts', {
    './Drawables/DrawableComponent': { default: cubeDrawables },
    './GeometryManager': { geometryManager: cubeGeometry },
    './Materials/MaterialManager': { materialManager: sceneMaterials },
  }),
  '../../Renderer/Materials/MaterialManager': { materialManager: sceneMaterials },
  'wgpu-matrix': require('wgpu-matrix'),
  '../../Renderer/TransformRuntime': load('src/Renderer/TransformRuntime.ts'),
  '../../Renderer/Drawables/SceneNodes/RenderNode': renderNodes,

});

const propertyTypes = load('src/Renderer/Properties/Types.ts');
const propsBase = load('src/Renderer/Properties/PropsBase.ts', { './Types': propertyTypes });
const componentDefinitions = load('src/Properties/Components.ts', {
  './Animation': animationFields,
  './Particles': particleSchema,
  './Mesh': meshSchema,
  './Schema': load('src/Properties/Schema.ts'),
  '../Renderer/PointShadowSettings': load('src/Renderer/PointShadowSettings.ts'),
});
const lightRuntime = load('src/Renderer/LightRuntime.ts', {
  '../Properties/Components': componentDefinitions, './Photometry': photometry,
});
const lightModule = load('src/Renderer/Properties/LightProps.ts', {
  '../LightRuntime': lightRuntime,
  '../../Properties/Components': componentDefinitions,
  '../PointShadowSettings': load('src/Renderer/PointShadowSettings.ts'),
  './PropsBase': propsBase,
});

const { default: LightProps, LIGHT_DEFAULT_ATTENUATION, SPOT_LIGHT_DEFAULTS } = lightModule;
const propertyBase = load('src/Renderer/Properties/PropertyBase.ts');
const properties = load('src/Renderer/Properties/Property.ts', {
  '../ParticleSystem/Types': particleTypes, './PropertyBase': propertyBase, 'wgpu-matrix': require('wgpu-matrix'),
});
const placementRuntime = load('src/Renderer/MeshPlacementRuntime.ts', {
  './Materials/MaterialRuntime': materialRuntime,
});
const { default: MeshProps } = load('src/Renderer/Properties/MeshProps.ts', {
  '../../Properties/Mesh': meshSchema,
  '../Drawables/Shapes/ShapeRegistry': shapeRegistry,
  '../MeshRuntime': load('src/Renderer/MeshRuntime.ts', {
    './MeshPlacementRuntime': placementRuntime, './Drawables/Shapes/ShapeRegistry': shapeRegistry,
  }),
  './Property': properties, './PropsBase': propsBase, './Types': propertyTypes,
});
const cubeModule = load('src/Renderer/Properties/CubeProps.ts', {
  '../../Properties/Components': componentDefinitions,
  '../CubeRuntime': load('src/Renderer/CubeRuntime.ts', { './MeshPlacementRuntime': placementRuntime }),
  './Property': properties, './PropsBase': propsBase, './Types': propertyTypes,
});
const AnimationPlayer = load('src/Animation/AnimationPlayer.ts', {
  './PlayerRuntime': load('src/Animation/PlayerRuntime.ts'),
  '../Properties/Components': componentDefinitions,
  '../Renderer/Types': rendererTypes,
  '../Renderer/Properties/Types': propertyTypes,
  '../Renderer/Properties/Property': properties,
  '../Renderer/Properties/PropsBase': load('src/Renderer/Properties/PropsBase.ts', { './Types': propertyTypes }),
}).default;
const moduleProps = load('src/Renderer/Properties/PSModule.ts', { './Property': properties, './Types': propertyTypes });
const { PSBursts } = load('src/Renderer/Properties/PSBursts.ts', { './Property': properties });
const psValue = load('src/Renderer/Properties/PSValue.ts', {
  '../Math': load('src/Renderer/Math.ts', { 'wgpu-matrix': matrix }),
  '../ParticleSystem/Types': particleTypes,
  './PropertyBase': propertyBase,
  './PSCurve': load('src/Renderer/Properties/PSCurve.ts'),
});
const psCurve = load('src/Renderer/Properties/PSCurve.ts');
const { default: PSValue3D } = load('src/Renderer/Properties/PSValue3D.ts', {
  './PSValue': psValue,
  '../ParticleSystem/Types': particleTypes,
  './PropertyBase': propertyBase,
  './PSCurve': psCurve,
  './PSValue2': load('src/Renderer/Properties/PSValue2.ts', { './PSCurve': psCurve }),
});
const particleRuntimeModule = load('src/Renderer/ParticleSystem/ParticleRuntime.ts', {
  '../Materials/MaterialRuntime': materialRuntime,
  '../../Properties/Particles': particleSchema, './Samplers': samplers, './Emitter': emitterModule, './Types': particleTypes,
});
const { default: Emissions } = load('src/Renderer/ParticleSystem/Emissions.ts', {
  '../../Properties/Components': componentDefinitions,
  '../Properties/Property': properties,
  '../Properties/PSModule': moduleProps,
  '../Properties/PSBursts': { PSBursts },
  './ParticleRuntime': particleRuntimeModule,
  '../Properties/PSValue': psValue,
  '../Properties/Types': load('src/Renderer/Properties/Types.ts'),
  uuid: require('uuid'),
});

const { default: PSColor } = load('src/Renderer/Properties/PSColor.ts', {
  '../Math': load('src/Renderer/Math.ts', { 'wgpu-matrix': matrix }),
  '../ParticleSystem/Types': particleTypes,
  './PropertyBase': propertyBase,
  '../ParticleSystem/Gradient': load('src/Renderer/ParticleSystem/Gradient.ts', {
    '../Math': load('src/Renderer/Math.ts', { 'wgpu-matrix': matrix }),
  }),
});

const shapeImports = {
  'wgpu-matrix': require('wgpu-matrix'),
  '../Types': particleTypes,
  '../../Properties/Property': properties,
  '../../Properties/Types': load('src/Renderer/Properties/Types.ts'),
};
const { default: Shape } = load('src/Renderer/ParticleSystem/Shapes/Shape.ts', {
  ...shapeImports,
  '../../Properties/PSModule': moduleProps,
  './Cone': load('src/Renderer/ParticleSystem/Shapes/Cone.ts', shapeImports),
  './Sphere': load('src/Renderer/ParticleSystem/Shapes/Sphere.ts', shapeImports),
});

const { default: Collision, COLLISION_DEFAULTS } = load('src/Renderer/ParticleSystem/Collision.ts', {
  '../Properties/PSModule': moduleProps,
  '../Properties/Property': properties,
  '../Properties/Types': load('src/Renderer/Properties/Types.ts'),
});

const lifetimeImports = {
  '../Properties/PSModule': moduleProps,
  '../Properties/PSValue3D': { default: PSValue3D },
  '../Properties/PSValue': psValue,
  '../Properties/PSColor': { default: PSColor },
  '../Properties/Types': load('src/Renderer/Properties/Types.ts'),
  './Types': particleTypes,
};
const lifetimeModules = {
  lifetimeSize: load('src/Renderer/ParticleSystem/LifetimeSize.ts', lifetimeImports).default,
  lifetimeRotation: load('src/Renderer/ParticleSystem/LifetimeRotation.ts', lifetimeImports).default,
  lifetimeColor: load('src/Renderer/ParticleSystem/LifetimeColor.ts', lifetimeImports).default,
  lifetimeVelocity: load('src/Renderer/ParticleSystem/LifetimeVelocity.ts', lifetimeImports).default,
};

class HeadlessSceneObject {
  static fromDescriptor({ id, name }, components) {
    const defaults = { enabled: true, static: false, translate: [0, 0, 0], rotate: [0, 0, 0], scale: [1, 1, 1] };
    const values = { ...defaults, ...components.get('Transform') };
    const transform = Object.fromEntries(Object.keys(values).map((channel) => [
      channel, { get: () => values[channel], override: false },
    ]));
    function makeProperty(initialValue) {
      let value = initialValue;
      return { get: () => value, replace: (next) => { value = next; } };
    }
    const rendererDefaults = { enabled: true, mode: 'Billboard', renderAlignment: 'View', materialId: undefined, meshId: undefined };
    const makeParticle = (descriptor) => ({
      resetRuntime() {
        this.emissions.runtime.reset(this.emissions.rate.get());
        this.emissions.runtime.emissionsEnabled = this.emissions.enabled.get();
      },
      duration: makeProperty(descriptor.duration ?? 5),
      startDelay: makeProperty(descriptor.startDelay ?? 0),
      loop: makeProperty(descriptor.loop ?? true),
      maxPoints: makeProperty(descriptor.maxPoints ?? particleTypes.PARTICLE_SYSTEM_DEFAULTS.maxPoints),
      space: makeProperty(descriptor.space ?? particleTypes.PARTICLE_SYSTEM_DEFAULTS.space),
      emissions: new Emissions(descriptor.emissions),
      lifetime: new psValue.default(descriptor.lifetime, particleTypes.PARTICLE_VALUE_DEFAULTS.lifetime),
      startSpeed: new psValue.default(descriptor.startSpeed, particleTypes.PARTICLE_VALUE_DEFAULTS.startSpeed),
      gravityModifier: new psValue.default(descriptor.gravityModifier, particleTypes.PARTICLE_VALUE_DEFAULTS.gravityModifier),
      startSize: new PSValue3D(descriptor.startSize),
      startRotation: new PSValue3D(descriptor.startRotation),
      startColor: new PSColor(descriptor.startColor),
      shape: new Shape(descriptor.shape),
      collision: new Collision(descriptor.collision),
      ...Object.fromEntries(Object.entries(lifetimeModules).map(([key, Module]) => [key, new Module(descriptor[key])])),
      renderer: Object.fromEntries(Object.entries(rendererDefaults).map(([key, fallback]) => [
        key, makeProperty(descriptor.renderer?.[key] ?? fallback),
      ])),
    });
    let liveName = name;
    return {
      id,
      name: { get: () => liveName },
      components: {
        ...(components.has('AnimationPlayer') && { AnimationPlayer: new AnimationPlayer(components.get('AnimationPlayer')) }),
        ...(components.has('Transform') && { Transform: transform }),
        ...(components.has('ParticleSystem') && { ParticleSystem: makeParticle(components.get('ParticleSystem')) }),
        ...(components.has('Light') && { Light: new LightProps(components.get('Light')) }),
        ...(components.has('Cube') && { Cube: new cubeModule.default(components.get('Cube')) }),
      },
      get isTopLevel() { return this.node?.sceneId === this.node?.scene.root?.sceneId; },
      removeComponent(type) { delete this.components[type]; },
      updateComponent(type, descriptor, override, reset) {
        if (type === 'AnimationPlayer') {
          const player = this.components.AnimationPlayer;
          if (reset && !player) this.components.AnimationPlayer = new AnimationPlayer(descriptor);
          else if (reset) player.replace(descriptor);
          else player?.applyModifications(descriptor, override);
          return;
        }
        if (reset && type === 'Light' && !this.components.Light) {
          this.components.Light = new LightProps(descriptor);
          return;
        }
        if (reset && type === 'ParticleSystem' && !this.components.ParticleSystem) {
          this.components.ParticleSystem = makeParticle(descriptor);
          return;
        }
        const light = this.components.Light;
        const particle = this.components.ParticleSystem;
        if (type === 'name') {
          liveName = descriptor;
          return;
        }
        if (type === 'Light' && light) {
          light.applyModifications(descriptor, reset);
          return;
        }
        if (type === 'ParticleSystem' && particle) {
          for (const [key, fallback] of Object.entries({ duration: 5, startDelay: 0, loop: true, maxPoints: 50, space: particleTypes.SpaceType.Local })) {
            if (reset || descriptor[key] !== undefined) {
              particle[key].replace(descriptor[key] ?? fallback);
            }
          }
          for (const key of ['lifetime', 'startSpeed', 'gravityModifier']) {
            if (reset || descriptor[key]) {
              particle[key].update(descriptor[key] ?? particleTypes.PARTICLE_VALUE_DEFAULTS[key], override);
            }
          }
          for (const key of ['startSize', 'startRotation']) {
            if (reset || descriptor[key]) {
              particle[key].update(descriptor[key] ?? particleTypes.PARTICLE_VALUE_3D_DEFAULT, override);
            }
          }
          if (reset || descriptor.startColor) {
            particle.startColor.update(descriptor.startColor ?? {}, override);
          }
          if (reset || descriptor.shape) {
            const shape = reset ? new Shape(descriptor.shape).toDescriptor(false) : descriptor.shape;
            particle.shape.update(shape, override);
          }
          if (reset || descriptor.collision) {
            particle.collision.update(reset ? { ...COLLISION_DEFAULTS, ...descriptor.collision } : descriptor.collision, override);
          }
          for (const [key, Module] of Object.entries(lifetimeModules)) {
            if (reset || descriptor[key]) {
              const module = reset ? new Module(descriptor[key]).toDescriptor(false) : descriptor[key];
              particle[key].update(module, override);
            }
          }
          particle.emissions.update(reset ? { enabled: true, rate: 2, ...descriptor.emissions } : descriptor.emissions,
            override, reset);
          for (const [key, fallback] of Object.entries(rendererDefaults)) {
            if (reset || Object.hasOwn(descriptor.renderer ?? {}, key)) {
              particle.renderer[key].replace(descriptor.renderer?.[key] ?? fallback);
            }
          }
          return;
        }
        if (type === 'Cube') {
          this.components.Cube.applyModifications(descriptor, override, reset);
          return;
        }
        if (type !== 'Transform') {
          return;
        }
        for (const [channel, axes] of Object.entries(reset ? { ...defaults, ...descriptor } : descriptor)) {
          values[channel] = axes;
          transform[channel].override = override;
        }
        this.node?.transformChanged(reset ? undefined : descriptor);
      },
    };
  }
}

const store = {};
const cameraRuntime = load('src/Renderer/CameraRuntime.ts', {
  '../Properties/Components': componentDefinitions, 'wgpu-matrix': matrix,
});
const cameraModule = load('src/Renderer/Properties/CameraProps.ts', {
  '../../Properties/Components': componentDefinitions, '../CameraRuntime': cameraRuntime,
  './Property': properties, './PropsBase': propsBase, './Types': propertyTypes,
});
const editing = load('src/Properties/Editing.ts', {
  '../Renderer/Photometry': photometry,
  '../Renderer/Drawables/Shapes/ShapeRegistry': shapeRegistry,
  '../Renderer/CameraRuntime': cameraRuntime, './Components': componentDefinitions, '../Renderer/Types': rendererTypes,
});
const references = load('src/Scene/SceneObjectReference.ts');
const presets = load('src/Scene/LightingPresets.ts');
const targets = load('src/Scene/PresetTargets.ts', {
  './SceneObjectReference.ts': references, './LightingPresets.ts': presets,
});
const sceneEnvironment = load('src/Properties/SceneEnvironment.ts', {
  './Schema.ts': load('src/Properties/Schema.ts'),
});
const sceneImports = {
  '../LightingPreview': load('src/Scene/LightingPreview.ts', {
    './PresetTargets': targets, './SceneObjectReference': references,
  }),
  '../SceneProbeRuntime': load('src/Scene/SceneProbeRuntime.ts', {
    '../Renderer/Gpu': { gpu: { onDeviceChanged: () => () => {} } },
    '../Renderer/Materials/MaterialManager': { materialManager: sceneMaterials },
  }),
  '../../Properties/SceneEnvironment': sceneEnvironment,
  '../../Environment/SceneEnvironmentRuntime': load('src/Environment/SceneEnvironmentRuntime.ts', {
    '../Properties/SceneEnvironment': sceneEnvironment,
  }),
  '../../Properties/Mesh': meshSchema,
  'wgpu-matrix': matrix,
  '../LightingPresets': presets, '../PresetTargets': targets,
  '../SceneObjectReference': references,
  '../ReferenceRemapper': load('src/Scene/ReferenceRemapper.ts', { './SceneObjectReference.ts': references }),
  '../../Properties/Components': componentDefinitions,
  '../../Properties/Inheritance': inheritance,
  '../../Properties/Editing': editing,
  '../../State/SaveQueue': load('src/State/SaveQueue.ts'),
  '../../Http/src': Http,
  '../../Renderer/Types': rendererTypes,
  './SceneNode': SceneNode,
  './SceneObject': { default: HeadlessSceneObject },
  '../../State/store': { store },
  '../../Project/Types/ProjectItem': {
    default: class {
      constructor(id, name, type, parent, itemId) {
        Object.assign(this, { id, name, type, parent, itemId });
      }
    },
  },
  './Types': { isTreeNodeDescriptor: (row) => row?.sceneObjectId !== undefined },
  './ModifierNode': load('src/Scene/Types/ModifierNode.ts'),
};
const sceneObjectModule = load('src/Scene/Types/SceneObject.ts', {
  '../../Properties/Components': componentDefinitions,
  '../../Animation/AnimationPlayer': { default: AnimationPlayer },
  '../../Renderer/ParticleSystem/ParticleSystemProps': load('src/Renderer/ParticleSystem/ParticleSystemProps.ts', {
    '../../Properties/Particles': particleSchema,
    ...lifetimeImports,
    '../Properties/PropsBase': propsBase,
    '../Properties/Property': properties,
    './Collision': { default: Collision },
    './Emissions': { default: Emissions },
    './ParticleRuntime': particleRuntimeModule,
    './Shapes/Shape': { default: Shape },
    './Renderer': load('src/Renderer/ParticleSystem/Renderer.ts', {
      ...lifetimeImports, '../Properties/Property': properties,
    }),
    './LifetimeSize': { default: lifetimeModules.lifetimeSize },
    './LifetimeRotation': { default: lifetimeModules.lifetimeRotation },
    './LifetimeColor': { default: lifetimeModules.lifetimeColor },
    './LifetimeVelocity': { default: lifetimeModules.lifetimeVelocity },
  }),
  '../../Renderer/Types': rendererTypes,
  '../../Renderer/Properties/Property': properties,
  '../../Renderer/Properties/LightProps': lightModule,
  '../../Renderer/Properties/CubeProps': cubeModule,
  '../../Renderer/Properties/MeshProps': { default: MeshProps },
  '../../Renderer/Properties/ReflectionProbeProps': load('src/Renderer/Properties/ReflectionProbeProps.ts', {
    '../../Properties/Components': componentDefinitions, './Property': properties, './PropsBase': propsBase,
    './Types': propertyTypes,
  }),
  '../../Renderer/Properties/CameraProps': cameraModule,
  '../../Renderer/Properties/TransformProps': load('src/Renderer/Properties/TransformProps.ts', {
    '../../Properties/Components': componentDefinitions,
    './Property': properties, './Types': propertyTypes, './PropsBase': propsBase, 'wgpu-matrix': require('wgpu-matrix'),
  }),
});
const Scene = load('src/Scene/Types/Scene.ts', sceneImports).default;
const PropertyScene = load('src/Scene/Types/Scene.ts', { ...sceneImports, './SceneObject': sceneObjectModule }).default;

const createScene = require('./create-scene.cjs');

const ordinaryParent = (parentNodeId) => ({ parentNodeId, modifierNodeId: null, pathId: null });

test('scene history replays placement, override, attachment, move, and deletion in order', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Main scene');
    const outer = await createScene(db, 'Outer prefab');
    const beacon = await createScene(db, 'Beacon prefab');
    const baseTransform = { translate: [0, 0, 0], rotate: [0, 0, 0], scale: [1, 1, 1] };
    await db.query("insert into components(scene_object_id, type, props) values ($1, 'Transform', $2)",
      [beacon.objectId, JSON.stringify(baseTransform)]);
    const { root: target } = await expectSuccess(request('POST', `/api/scene-objects/${outer.id}`, {
      ...ordinaryParent(outer.rootNodeId), name: 'Attachment point',
    }));
    async function placeOuter() {
      const { root } = await expectSuccess(request('POST', `/api/tree-nodes/${main.id}`, {
        ...ordinaryParent(main.rootNodeId), subSceneId: outer.id,
      }));
      return root.id;
    }
    const outerA = await placeOuter();
    const outerB = await placeOuter();
    const scene = await Scene.fromDescriptor(main);
    const firstTarget = scene.root.children.find((node) => node.actualNodeId === outerA).children[0];
    const secondTarget = scene.root.children.find((node) => node.actualNodeId === outerB).children[0];
    assert.equal(firstTarget.id, target.id);
    assert.equal(secondTarget.id, target.id);

    await scene.instantiatePrefab(beacon.id, scene.root);
    const instance = scene.root.children.find((node) => node.sceneId === beacon.id);
    assert.ok(instance);
    assert.equal(scene.undoSceneLabel, 'Undo Place Beacon prefab');
    const instanceId = instance.actualNodeId;
    const angle = Math.PI / 4;
    scene.setTransformAxis(instance, 'rotate', 0, angle);
    assert.equal(scene.undoSceneLabel, 'Undo Change Rotation Override');
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    const child = await scene.addChild(undefined, 'Beacon attachment', instance);
    assert.ok(child);
    const childId = child.id;
    const childObjectId = child.sceneObject.id;
    const tracked = scene.references.track([scene.root], references.referenceFor(scene.root, child));
    const local = scene.references.track([instance], references.referenceFor(instance, child));
    await scene.moveNode(instance, firstTarget);
    await scene.deleteNode(instance);
    assert.equal(scene.undoSceneLabel, 'Undo Delete Beacon prefab');

    const instancePath = `/api/tree-nodes/${main.id}/${instanceId}`;
    async function verify({ parent, rotation, attached = false }) {
      assert.equal(tracked.current.status, attached ? 'resolved' : 'missing');
      assert.equal(local.current.status, attached ? 'resolved' : 'missing');
      if (attached) {
        assert.equal(references.referenceKey(local.current.address), JSON.stringify([[], childId]));
        const path = parent === firstTarget ? [outerA, instanceId] : [instanceId];
        assert.equal(references.referenceKey(tracked.current.address), JSON.stringify([path, childId]));
      }
      assert.equal(secondTarget.children.length, 0);
      const row = await db.query('select parent_node_id, root_scene_id from tree_nodes where id = $1', [instanceId]);
      const { rows: links } = await db.query(
        'select node_id, path_id from node_modifications where scene_id = $1 and added_nodes @> $2::jsonb',
        [main.id, JSON.stringify([instanceId])],
      );
      assert.deepEqual(links, parent === firstTarget ? [{ node_id: outerA, path_id: target.id }] : []);
      if (!parent) {
        assert.equal(row.rowCount, 0);
        assert.equal(scene.root.children.some((node) => node.actualNodeId === instanceId), false);
        assert.equal(firstTarget.children.length, 0);
      } else {
        assert.equal(row.rows[0]?.root_scene_id, beacon.id);
        assert.equal(row.rows[0]?.parent_node_id, parent === scene.root ? scene.root.id : null);
        const live = parent.children.find((node) => node.actualNodeId === instanceId);
        assert.ok(live);
        assert.equal(live.sceneObject.components.Transform.rotate.get()[0], rotation);
        assert.equal(live.children.length, attached ? 1 : 0);
        if (attached) {
          assert.equal(live.children[0].id, childId);
          assert.equal(live.children[0].sceneObject.id, childObjectId);
        }
        const saved = await expectSuccess(request('GET', instancePath));
        const modifier = saved.nodes.find((node) => node.id === instanceId);
        const override = modifier.modifications?.find(({ pathId }) => pathId === beacon.rootNodeId)?.sceneObject.Transform;
        assert.equal(override?.rotate[0] ?? 0, rotation);
      }
      const childRow = await db.query('select scene_object_id from tree_nodes where id = $1', [childId]);
      assert.equal(childRow.rows[0]?.scene_object_id, attached ? childObjectId : undefined);
    }

    const states = [
      {},
      { parent: scene.root, rotation: 0 },
      { parent: scene.root, rotation: angle },
      { parent: scene.root, rotation: angle, attached: true },
      { parent: firstTarget, rotation: angle, attached: true },
      {},
    ];
    await verify(states[5]);
    for (const state of states.slice(0, 5).reverse()) {
      await scene.stepSceneHistory('undo');
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
      await verify(state);
    }
    assert.equal(scene.canUndoScene, false);
    assert.equal(scene.undoSceneLabel, 'Undo scene edit');
    assert.equal(scene.redoSceneLabel, 'Redo Place Beacon prefab');
    for (const state of states.slice(1)) {
      await scene.stepSceneHistory('redo');
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
      await verify(state);
    }
    assert.equal(scene.canRedoScene, false);

    await scene.stepSceneHistory('undo');
    await verify(states[4]);
    const overrideAddress = { sceneId: main.id, modifierNodeId: instanceId, pathId: beacon.rootNodeId };
    const original = { rotate: [angle, 0, 0] };
    const newer = { rotate: [1, 0, 0] };
    async function writeOverride(previous, value) {
      await expectSuccess(request('PUT', '/api/node-modifications', {
        ...overrideAddress, change: { key: 'Transform', previous, value },
      }));
    }
    await writeOverride(original, newer);
    await scene.stepSceneHistory('redo');
    assert.match(scene.saveErrors.get('scene-history'), /subtree has changed/i);
    assert.equal(scene.redoSceneLabel, 'Redo Delete Beacon prefab');
    assert.equal(scene.canRedoScene, true);
    assert.equal(tracked.current.status, 'resolved');
    assert.equal(references.referenceKey(tracked.current.address), JSON.stringify([[outerA, instanceId], childId]));
    assert.equal(firstTarget.children[0].actualNodeId, instanceId);
    assert.equal(firstTarget.children[0].children[0].id, childId);
    const saved = await expectSuccess(request('GET', instancePath));
    const modifier = saved.nodes.find((node) => node.id === instanceId);
    assert.deepEqual(modifier.modifications.find(({ pathId }) => pathId === beacon.rootNodeId).sceneObject.Transform, newer);
    await writeOverride(newer, original);
    await scene.stepSceneHistory('redo');
    assert.equal(scene.saveErrors.has('scene-history'), false);
    await verify(states[5]);
  } finally {
    await db.end();
  }
});

test('ambiguous XOR paths reject expansion, override writes and attachments', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Collision scene');
    const outer = await createScene(db, 'Outer');
    const inner = await createScene(db, 'Inner');
    const { root } = await expectSuccess(request('POST', `/api/tree-nodes/${main.id}`, {
      ...ordinaryParent(main.rootNodeId), subSceneId: outer.id,
    }));
    const address = { sceneId: main.id, modifierNodeId: root.id, pathId: outer.rootNodeId };
    const change = { key: 'name', previous: null, value: 'Only the outer node' };
    await expectSuccess(request('PUT', '/api/node-modifications', { ...address, change }));
    // Introduce a second target after an override already exists.
    const nestedId = outer.rootNodeId ^ inner.rootNodeId;
    await db.query('insert into tree_nodes(id, scene_id, parent_node_id, root_scene_id) values ($1,$2,$3,$4)',
      [nestedId, outer.id, outer.rootNodeId, inner.id]);
    const broken = await PropertyScene.fromDescriptor(main);
    assert.match(broken.treeError, /multiple nodes at path/);
    assert.ok(!broken.root);
    for (const target of [undefined, { sceneId: outer.id, nodeId: outer.rootNodeId }]) {
      const result = await request('PUT', '/api/node-modifications', {
        ...address, change: { ...change, previous: change.value, value: 'Ambiguous', target },
      });
      assert.equal(result.status, 409);
    }
    const parent = { parentNodeId: null, modifierNodeId: root.id, pathId: address.pathId };
    const duplicate = await request('POST', `/api/tree-nodes/${main.id}`, {
      ...ordinaryParent(main.rootNodeId), subSceneId: outer.id,
    });
    assert.equal(duplicate.status, 409);
    const placement = await request('POST', `/api/tree-nodes/${main.id}`, { ...parent, subSceneId: inner.id });
    assert.equal(placement.status, 409);
    const child = await request('POST', `/api/scene-objects/${main.id}`, { ...parent, name: 'Ambiguous child' });
    assert.equal(child.status, 409);
    await db.query('delete from tree_nodes where scene_id=$1 and id=$2', [outer.id, nestedId]);
    const repaired = await PropertyScene.fromDescriptor(main);
    assert.equal(repaired.root.children.length, 1);
    assert.equal(repaired.root.children[0].sceneObject.name.get(), change.value);
    assert.equal(repaired.root.children[0].children.length, 0);
  } finally {
    await db.end();
  }
});

test('prefab conversion keeps original and generated identities across history', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Conversion scene');
    const { rows: [{ id: folderId }] } = await db.query(
      "insert into folder_items(name, type) values ('Prefabs', 'folder') returning id",
    );
    const folder = { id: folderId, items: [], addItem(item) { this.items.push(item); } };
    const scene = await Scene.fromDescriptor(main);
    const parent = await scene.addChild(undefined, 'Parent', scene.root);
    const child = await scene.addChild(undefined, 'Original child', parent);
    const childId = child.id;
    const objectId = child.sceneObject.id;
    await scene.renameNode(child, 'Renamed child');
    const world = await createScene(db, 'Uses the converted subtree');
    const { root: placement } = await expectSuccess(request('POST', `/api/tree-nodes/${world.id}`, {
      ...ordinaryParent(world.rootNodeId), subSceneId: main.id,
    }));
    await expectSuccess(request('PUT', '/api/node-modifications', {
      sceneId: world.id, modifierNodeId: placement.id, pathId: childId,
      change: { key: 'name', previous: null, value: 'Outer override' },
    }));
    const tracked = scene.references.track([scene.root], references.referenceFor(scene.root, child));
    const local = scene.references.track([parent], references.referenceFor(parent, child));
    const self = scene.references.track([child], { instancePath: [], nodeId: null });
    async function verifyOuterReference() {
      const outer = await PropertyScene.fromDescriptor(world);
      const instance = outer.root.children[0];
      const leaf = instance.children[0].children[0];
      const address = JSON.parse(JSON.stringify(references.referenceFor(outer.root, leaf)));
      const modifier = scene.root.children[0].modifierNode;
      const expectedId = modifier ? childId ^ modifier.id : childId;
      assert.equal(tracked.current.status, 'resolved');
      assert.equal(local.current.status, 'resolved');
      assert.equal(self.current.status, 'resolved');
      assert.equal(references.referenceKey(tracked.current.address), JSON.stringify([modifier ? [modifier.id] : [], expectedId]));
      assert.equal(references.referenceKey(local.current.address), JSON.stringify([[], expectedId]));
      assert.equal(references.referenceKey(self.current.address), '[[],null]');
      assert.deepEqual(address, modifier
        ? { instancePath: [placement.id, modifier.id], nodeId: childId ^ modifier.id }
        : { instancePath: [placement.id], nodeId: childId });
      const index = new references.SceneReferenceIndex(references.descendants(outer.root, false));
      assert.equal(index.resolve(address).node, leaf);
      assert.equal(leaf.getPathId(instance.modifierNode), childId);
      assert.equal(leaf.sceneObject.id, objectId);
      assert.equal(leaf.sceneObject.name.get(), 'Outer override');
    }
    await verifyOuterReference();
    await scene.createPrefab(parent, folder);
    await verifyOuterReference();
    assert.equal(folder.items.length, 1);
    const [{ id: itemId, itemId: prefabId }] = folder.items;
    const modifierId = scene.root.children[0].actualNodeId;
    assert.ok(scene.root.children[0].modifierNode);
    assert.equal(scene.root.children[0].children[0].sceneObject.name.get(), 'Renamed child');

    const other = await expectSuccess(request('POST', `/api/tree-nodes/${main.id}`, {
      ...ordinaryParent(main.rootNodeId), subSceneId: prefabId,
    }));
    await scene.stepSceneHistory('undo');
    assert.match(scene.saveErrors.get('scene-history'), /in use elsewhere/i);
    assert.equal(folder.items[0].id, itemId);
    assert.equal(scene.root.children[0].actualNodeId, modifierId);
    assert.equal(scene.canRedoScene, false);
    await expectSuccess(request('DELETE', `/api/tree-nodes/${main.id}/${other.root.id}`));

    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }
    await step('undo');
    assert.equal(folder.items.length, 0);
    assert.equal(scene.root.children[0].id, parent.id);
    await verifyOuterReference();
    const restored = scene.root.children[0].children[0];
    assert.equal(restored.id, childId);
    assert.equal(restored.sceneObject.id, objectId);
    assert.equal(restored.sceneObject.name.get(), 'Renamed child');
    assert.equal((await db.query('select id from scenes where id = $1', [prefabId])).rowCount, 0);
    assert.equal((await db.query('select id from folder_items where id = $1', [itemId])).rowCount, 0);

    await step('undo');
    assert.equal(restored.sceneObject.name.get(), 'Original child');
    await step('redo');
    assert.equal(restored.sceneObject.name.get(), 'Renamed child');
    await step('redo');
    assert.equal(folder.items[0].id, itemId);
    await verifyOuterReference();
    assert.equal(folder.items[0].itemId, prefabId);
    assert.equal(scene.root.children[0].actualNodeId, modifierId);
    assert.equal(scene.root.children[0].children[0].sceneObject.id, objectId);
    const saved = await expectSuccess(request('GET', `/api/tree-nodes/${main.id}/${modifierId}`));
    assert.ok(saved.objects.some((object) => object.id === objectId && object.name === 'Renamed child'));
  } finally {
    await db.end();
  }
});

test('conversion without history preserves the chosen nested placement across rewritten modifier IDs', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Nested conversion');
    const inner = await createScene(db, 'Repeated');
    const { rows: [{ id }] } = await db.query(
      "insert into folder_items(name, type) values ('Nested prefabs', 'folder') returning id",
    );
    const scene = await Scene.fromDescriptor(main);
    const group = await scene.addChild(undefined, 'Group', scene.root);
    await scene.instantiatePrefab(inner.id, group);
    await scene.instantiatePrefab(inner.id, group);
    const chosen = group.children[1];
    const oldId = chosen.actualNodeId;
    const tracked = scene.references.track([scene.root], references.referenceFor(scene.root, chosen));
    await db.query('update scenes set default_camera=$2 where id=$1',
      [main.id, tracked.current.address]);
    const label = scene.undoSceneLabel;
    await scene.createPrefab(group, { id, addItem() {} });
    assert.equal(scene.undoSceneLabel, label);
    const modifierId = scene.root.children[0].actualNodeId;
    assert.equal(tracked.current.status, 'resolved');
    assert.equal(references.referenceKey(tracked.current.address),
      JSON.stringify([[modifierId, oldId ^ modifierId], inner.rootNodeId]));
    const reopened = await Scene.fromDescriptor(main);
    const index = new references.SceneReferenceIndex(references.descendants(reopened.root, false));
    const { rows: [owner] } = await db.query('select default_camera as address, default_camera_revision as revision from scenes where id=$1',
      [main.id]);
    assert.equal(owner.revision, 1);
    assert.equal(references.referenceKey(owner.address), references.referenceKey(tracked.current.address));
    const match = index.resolve(owner.address);
    assert.equal(match.node.actualNodeId, oldId ^ modifierId);
  } finally {
    await db.end();
  }
});

test('ordinary component property edits preserve grouping and share scene history with renames', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Particle history scene');
    const { rows: [{ id: materialId }] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Test material', 1, '{}') returning id",
    );
    const scene = await Scene.fromDescriptor(main);
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => ({ renderer: { enabled: false }, loop: true }) },
    }, 'Emitter', scene.root);
    const objectId = node.sceneObject.id;
    const particle = node.sceneObject.components.ParticleSystem;
    const url = `/api/scene-objects/${objectId}/components/ParticleSystem/property`;
    async function readParticle() {
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [objectId],
      );
      return props;
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }
    function edit(path, field, defaultValue, grouping, value) {
      scene.setComponentProperty(node, { componentType: 'ParticleSystem', path, field, defaultValue, grouping }, value);
    }
    edit(['duration'], particle.duration, 5, 'typing', 1);
    edit(['duration'], particle.duration, 5, 'typing', 12);
    assert.equal(particle.duration.get(), 12);
    await scene.renameNode(node, 'Renamed emitter');
    edit(['startDelay'], particle.startDelay, 0, 'typing', 1);
    edit(['startDelay'], particle.startDelay, 0, 'typing', 15);
    edit(['loop'], particle.loop, true, 'discrete', false);
    edit(['loop'], particle.loop, true, 'discrete', true);
    edit(['renderer', 'materialId'], particle.renderer.materialId, undefined, 'discrete', materialId);
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.deepEqual(await readParticle(), {
      duration: 12, startDelay: 15, loop: true, renderer: { enabled: false, materialId },
    });

    await step('undo');
    assert.equal(particle.renderer.materialId.get(), undefined);
    assert.equal(particle.duration.get(), 12);
    assert.equal(particle.startDelay.get(), 15);
    assert.equal(particle.loop.get(), true);
    await step('undo');
    assert.equal(particle.loop.get(), false);
    assert.equal(particle.startDelay.get(), 15);
    await step('undo');
    assert.equal(particle.loop.get(), true);
    await step('undo');
    assert.equal(particle.startDelay.get(), 0);
    assert.equal((await readParticle()).startDelay, undefined);
    assert.equal(node.sceneObject.name.get(), 'Renamed emitter');
    await step('undo');
    assert.equal(node.sceneObject.name.get(), 'Emitter');
    assert.equal(particle.duration.get(), 12);
    await step('undo');
    assert.equal(particle.duration.get(), 5);
    assert.equal((await readParticle()).duration, undefined);

    await step('redo');
    assert.equal(particle.duration.get(), 12);
    await step('redo');
    await step('redo');
    assert.equal(particle.startDelay.get(), 15);
    await step('redo');
    assert.equal(particle.loop.get(), false);
    await step('redo');
    assert.equal(particle.loop.get(), true);
    await step('redo');
    assert.equal(particle.renderer.materialId.get(), materialId);

    // The same endpoint handles a component the server has no special handling for.
    await db.query(
      "insert into components(scene_object_id, type, props) values ($1, 'CustomEmitter', $2)",
      [objectId, JSON.stringify({ settings: { label: 'original', enabled: true } })],
    );
    const customComponentUrl = `/api/scene-objects/${objectId}/components/CustomEmitter`;
    const customProps = { settings: { label: 'original', enabled: true } };
    await expectSuccess(request('PATCH', customComponentUrl, customProps, {
      Cookie: 'component-test=synthetic',
      'X-Component-Test': 'synthetic',
    }));
    const { rows: [{ props: savedCustomProps }] } = await db.query(
      "select props from components where scene_object_id = $1 and type = 'CustomEmitter'",
      [objectId],
    );
    assert.deepEqual(savedCustomProps, customProps);
    const customUrl = `${customComponentUrl}/property`;
    const custom = await expectSuccess(request('PATCH', customUrl, {
      path: ['settings', 'label'], previous: { value: 'original' }, value: { value: null },
    }));
    assert.deepEqual(custom, { settings: { label: null, enabled: true } });
    const removed = await expectSuccess(request('PATCH', customUrl, {
      path: ['settings', 'label'], previous: { value: null }, value: null,
    }));
    assert.deepEqual(removed, { settings: { enabled: true } });

    // An unrelated changed field survives replay, while a newer value of the same field blocks it.
    await expectSuccess(request('PATCH', url, { path: ['duration'], previous: { value: 12 }, value: { value: 20 } }));
    await step('undo');
    assert.equal((await readParticle()).duration, 20);
    await step('redo');
    await expectSuccess(request('PATCH', url, { path: ['renderer', 'materialId'], previous: { value: materialId }, value: null }));
    await scene.stepSceneHistory('undo');
    assert.match(scene.saveErrors.get('scene-history'), /saved component property changed/i);
    assert.equal(scene.canRedoScene, false);
    assert.deepEqual(await readParticle(), { duration: 20, startDelay: 15, loop: true, renderer: { enabled: false } });
  } finally {
    await db.end();
  }
});

test('light numeric edits group and an attenuation preset replays atomically', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Light history scene');
    const color = [0.25, 0.5, 1, 1];
    const scene = await Scene.fromDescriptor(main);
    const node = await scene.addChild({
      type: 'Light', props: { toDescriptor: () => ({ color, ...LIGHT_DEFAULT_ATTENUATION }) },
    }, 'Light', scene.root);
    const objectId = node.sceneObject.id;
    const light = node.sceneObject.components.Light;
    const property = (key) => ({
      path: [key], defaultValue: LIGHT_DEFAULT_ATTENUATION[key],
      field: { get: () => light[key], replace: (value) => { light[key] = value; } },
    });
    function type(key, value) {
      scene.setComponentProperty(node, { ...property(key), componentType: 'Light', grouping: 'typing' }, value);
    }
    async function saved() {
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'Light'", [objectId],
      );
      return props;
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }
    function assertLive(expected) {
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(light[key], value);
    }

    type('constant', 2);
    type('constant', 21);
    type('linear', 0.2);
    type('linear', 0.25);
    type('quadratic', 0.7);
    type('quadratic', 0.72);
    const custom = { constant: 21, linear: 0.25, quadratic: 0.72 };
    const preset = { constant: 1, linear: 0.045, quadratic: 0.0075 };
    scene.setComponentProperties(node, 'Light',
      Object.entries(preset).map(([key, value]) => ({ ...property(key), value })));
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.deepEqual(await saved(), { color, ...preset });
    assertLive(preset);

    const newColor = [0.7, 0.4, 0.2, 1];
    const url = `/api/scene-objects/${objectId}/components/Light/property`;
    await expectSuccess(request('PATCH', url, { path: ['color'], previous: { value: color }, value: { value: newColor } }));
    await step('undo');
    assert.deepEqual(await saved(), { color: newColor, ...custom });
    assertLive({ color: newColor, ...custom });
    await step('undo');
    assertLive({ ...custom, quadratic: LIGHT_DEFAULT_ATTENUATION.quadratic });
    await step('undo');
    assertLive({ constant: 21, linear: LIGHT_DEFAULT_ATTENUATION.linear });
    await step('undo');
    assertLive(LIGHT_DEFAULT_ATTENUATION);

    await step('redo');
    await step('redo');
    await step('redo');
    await step('redo');
    assert.deepEqual(await saved(), { color: newColor, ...preset });

    await expectSuccess(request('PATCH', url, {
      path: ['quadratic'], previous: { value: preset.quadratic }, value: { value: 0.5 },
    }));
    await scene.stepSceneHistory('undo');
    assert.match(scene.saveErrors.get('scene-history'), /saved component property changed/i);
    assert.deepEqual(await saved(), { color: newColor, ...preset, quadratic: 0.5 });
    assert.equal(scene.canRedoScene, false);

    const colorOptions = {
      path: ['color'], componentType: 'Light', grouping: 'gesture', defaultValue: [1, 1, 1, 1],
      field: { get: () => light.color, replace: (value) => { light.color = [...value]; } },
    };
    const firstColor = [0.3, 0.45, 0.6, 1];
    const lastColor = [0.2, 0.5, 0.15, 1];
    const nextPreset = { constant: 1, linear: 0.07, quadratic: 0.017 };
    scene.setComponentProperty(node, colorOptions, [0.3, 0.45, 0.1, 1]);
    // Even a pause longer than the typing debounce must stay inside the drag.
    await delay(300);
    assert.deepEqual((await saved()).color, newColor);
    scene.setComponentProperty(node, colorOptions, firstColor);
    scene.finishPropertyEdits();
    scene.setComponentProperties(node, 'Light',
      Object.entries(nextPreset).map(([key, value]) => ({ ...property(key), value })));
    scene.setComponentProperty(node, colorOptions, [0.2, 0.5, 0.1, 1]);
    scene.setComponentProperty(node, colorOptions, lastColor);
    scene.finishPropertyEdits();
    await scene.pendingSaves;
    assert.deepEqual(await saved(), { color: lastColor, ...nextPreset });

    await step('undo');
    assertLive({ color: firstColor, ...nextPreset });
    await step('undo');
    assertLive({ color: firstColor, ...preset, quadratic: 0.5 });
    await step('undo');
    assertLive({ color: newColor, ...preset, quadratic: 0.5 });
    await step('redo');
    await step('redo');
    await step('redo');
    assert.deepEqual(await saved(), { color: lastColor, ...nextPreset });

    assert.equal(light.lightType, 'point');
    scene.setComponentProperty(node, {
      componentType: 'Light', path: ['lightType'], grouping: 'discrete', defaultValue: 'point',
      field: { get: () => light.lightType, replace: (value) => { light.lightType = value; } },
    }, 'directional');
    await scene.pendingSaves;
    assertLive({ lightType: 'directional', ...nextPreset });
    assert.deepEqual(await saved(), { lightType: 'directional', color: lastColor, ...nextPreset });
    await step('undo');
    assertLive({ lightType: 'point', ...nextPreset });
    assert.deepEqual(await saved(), { color: lastColor, ...nextPreset });
    await step('redo');
    assertLive({ lightType: 'directional', ...nextPreset });

    assert.equal(light.castShadows, true);
    scene.setComponentProperty(node, {
      componentType: 'Light', path: ['castShadows'], grouping: 'discrete', defaultValue: true,
      field: { get: () => light.castShadows, replace: (value) => { light.castShadows = value; } },
    }, false);
    await scene.pendingSaves;
    assertLive({ castShadows: false, lightType: 'directional' });
    assert.equal((await saved()).castShadows, false);
    await step('undo');
    assertLive({ castShadows: true, lightType: 'directional' });
    assert.equal((await saved()).castShadows, undefined);
    await step('redo');
    assertLive({ castShadows: false });

    scene.setComponentProperty(node, {
      componentType: 'Light', path: ['lightType'], grouping: 'discrete', defaultValue: 'point',
      field: { get: () => light.lightType, replace: (value) => { light.lightType = value; } },
    }, 'point');
    await scene.pendingSaves;
    assertLive({ pointCastShadows: false, castShadows: false, lightType: 'point' });
    scene.setComponentProperty(node, {
      componentType: 'Light', path: ['pointCastShadows'], grouping: 'discrete', defaultValue: false,
      field: { get: () => light.pointCastShadows, replace: (value) => { light.pointCastShadows = value; } },
    }, true);
    await scene.pendingSaves;
    assertLive({ pointCastShadows: true, castShadows: false });
    assert.equal((await saved()).pointCastShadows, true);
    await step('undo');
    assertLive({ pointCastShadows: false, castShadows: false });
    await step('redo');
    assertLive({ pointCastShadows: true, castShadows: false });

    assert.equal(light.pointShadowDistance, 60);
    scene.setComponentProperty(node, {
      componentType: 'Light', path: ['pointShadowDistance'], grouping: 'typing', defaultValue: 60,
      field: { get: () => light.pointShadowDistance, replace: (value) => { light.pointShadowDistance = value; } },
    }, 12);
    scene.finishPropertyEdits();
    await scene.pendingSaves;
    assertLive({ pointShadowDistance: 12, pointCastShadows: true });
    assert.equal((await saved()).pointShadowDistance, 12);
    await step('undo');
    assertLive({ pointShadowDistance: 60, pointCastShadows: true });
    assert.equal((await saved()).pointShadowDistance, undefined);
    await step('redo');
    assertLive({ pointShadowDistance: 12, pointCastShadows: true });
    assert.equal((await saved()).pointShadowDistance, 12);

    assertLive(SPOT_LIGHT_DEFAULTS);
    scene.setComponentProperty(node, {
      componentType: 'Light', path: ['lightType'], grouping: 'discrete', defaultValue: 'point',
      field: { get: () => light.lightType, replace: (value) => { light.lightType = value; } },
    }, 'spot');
    const settings = { spotRange: 15, spotOuterAngle: 72, spotInnerAngle: 42 };
    for (const [key, value] of Object.entries(settings)) {
      scene.setComponentProperty(node, {
        componentType: 'Light', path: [key], grouping: 'typing', defaultValue: SPOT_LIGHT_DEFAULTS[key],
        field: { get: () => light[key], replace: (next) => { light[key] = next; } },
      }, value);
      scene.finishPropertyEdits();
      await scene.pendingSaves;
    }
    assertLive({ lightType: 'spot', ...settings, pointShadowDistance: 12 });
    for (const [key, value] of Object.entries({ lightType: 'spot', ...settings })) {
      assert.equal((await saved())[key], value);
    }
    await step('undo');
    assertLive({ spotInnerAngle: SPOT_LIGHT_DEFAULTS.spotInnerAngle, spotOuterAngle: 72 });
    assert.equal((await saved()).spotInnerAngle, undefined);
    await step('redo');
    assertLive(settings);
    const reopened = await Scene.fromDescriptor(main);
    const reopenedLight = reopened.root.children[0].sceneObject.components.Light;
    for (const [key, value] of Object.entries({ lightType: 'spot', ...settings })) {
      assert.equal(reopenedLight[key], value);
    }

    const coneGesture = {
      componentType: 'Light', path: ['spotInnerAngle'], grouping: 'gesture',
      defaultValue: SPOT_LIGHT_DEFAULTS.spotInnerAngle,
      field: { get: () => light.spotInnerAngle, replace: (value) => { light.spotInnerAngle = value; } },
    };
    scene.setComponentProperty(node, coneGesture, 45);
    await delay(300);
    assert.equal((await saved()).spotInnerAngle, 42);
    scene.setComponentProperty(node, coneGesture, 50);
    scene.finishPropertyEdits();
    await scene.pendingSaves;
    assert.equal((await saved()).spotInnerAngle, 50);
    await step('undo');
    assertLive({ spotInnerAngle: 42, spotOuterAngle: 72, spotRange: 15, spotCastShadows: false });
    scene.setComponentProperty(node, {
      componentType: 'Light', path: ['spotCastShadows'], grouping: 'discrete', defaultValue: false,
      field: { get: () => light.spotCastShadows, replace: (value) => { light.spotCastShadows = value; } },
    }, true);
    await scene.pendingSaves;
    assert.equal((await saved()).spotCastShadows, true);
    await step('undo');
    assertLive({ spotCastShadows: false, pointCastShadows: true, castShadows: false });
    await step('redo');
    assertLive({ spotCastShadows: true, pointCastShadows: true, castShadows: false });
    assert.equal((await Scene.fromDescriptor(main)).root.children[0].sceneObject.components.Light.spotCastShadows, true);
  } finally {
    await db.end();
  }
});

test('physical lights preserve legacy defaults and reject invalid live writes before mutation', () => {
  const owner = new LightProps();
  assert.equal(owner.lightingMode, 'Legacy');
  assert.ok(!Object.hasOwn(owner.toDescriptor(), 'lightingMode'));
  owner.replace('lightingMode', 'Physical');
  const live = owner.runtime;
  for (const [key, invalid] of Object.entries({ luminousFlux: -1, illuminance: 1e9, sourceRadius: 1e7,
    temperatureK: 40001, useTemperature: 1 })) {
    const previous = live[key];
    for (const value of [invalid, NaN, Infinity]) {
      assert.throws(() => { live[key] = value; });
      assert.equal(live[key], previous);
    }
  }
  assert.throws(() => { live.color[1] = 1e30; });
  assert.throws(() => { live.color = [0.5, 1e30, 1]; });
  assert.deepEqual([...live.color], [1, 1, 1, 1]);
  const light = new Light.default(live);
  const values = { luminousFlux: [400 * Math.PI], intensity: [2], color: [0.5, 1, 1], sourceRadius: [0.2] };
  light.setPreview(values);
  const rgb = light.renderColor;
  assert.deepEqual([...rgb], [1, 2, 2, 1]);
  assert.equal(light.lighting.radiusSquared, 0.2 ** 2);
  values.luminousFlux[0] *= 2;
  assert.equal(light.renderColor, rgb);
  assert.equal(rgb[0], 2);
  values.intensity[0] = 1e35;
  assert.equal(light.renderColor[0], 2);
  values.luminousFlux[0] = 0;
  assert.equal(light.renderColor[0], 0);
  values.intensity[0] = 2;
  live.lightType = 'directional';
  values.illuminance = [200];
  assert.equal(light.renderColor[0], 2);
  live.useTemperature = true;
  values.temperatureK = [3000];
  assert.ok(Math.abs(light.renderColor[0] - 3.5334) < 0.001);
  light.setPreview();
  assert.equal(live.luminousFlux, 800);
  assert.equal(live.temperatureK, 6500);
  assert.equal(new LightProps(owner.toDescriptor()).lightingMode, 'Physical');
});

test('registered light definitions read production descriptors and preserve sparse settings', () => {
  const { lightProperties: light, createPropertyRegistry } = componentDefinitions;
  const registry = createPropertyRegistry();
  assert.equal(registry.find('Light'), light);
  assert.ok(light.entries.every(entry => entry.id === 'Light.lightingMode'
    ? !entry.scriptReadable && !entry.scriptWritable : entry.scriptReadable && entry.scriptWritable));
  assert.ok(Object.isFrozen(light.fields.lightType.codec.options));
  const plain = value => JSON.parse(JSON.stringify(value));
  for (const lightType of ['point', 'directional', 'spot']) {
    const saved = new LightProps({ lightType, color: [2, 0, 0, 1], castShadows: false }).toDescriptor();
    const values = light.decode(saved);
    const snapshot = light.encode(values);
    values.color[0] = 0;
    assert.deepEqual(plain(new LightProps(snapshot).toDescriptor()), plain(saved));
    assert.equal(snapshot.color[0], 2);
  }
  const patch = { spotInnerAngle: 0, spotCastShadows: false };
  assert.deepEqual(plain(light.encodeOverrides(light.decodeOverrides(patch))), patch);
  assert.throws(() => light.decode({ lightType: 'area' }), /Light.lightType/);
  assert.throws(() => light.decode({ color: [1, 2] }), /Light.color/);
  assert.throws(() => light.decode({ spotOuterAngle: 180 }), /Light.spotOuterAngle/);
});

test('player definitions preserve asset IDs, machine snapshots, nullable autoplay and missing overrides', () => {
  const { playerProperties: player } = componentDefinitions;
  assert.ok(player.entries.every(field => field.scriptReadable));
  assert.deepEqual([...player.entries.filter(field => field.scriptWritable).map(field => field.path.join('.'))], ['speed']);
  const plain = value => JSON.parse(JSON.stringify(value));
  const machine = {
    enabled: true, entry: 'idle', states: [{ id: 'idle', name: 'Idle', clipId: 7, x: 10, y: 20 }],
    parameters: [], transitions: [], layers: [{ clipId: 7, weight: 0.3 }],
  };
  const descriptor = { autoplay: 7, speed: 2, machine };
  const values = player.decode(new AnimationPlayer(descriptor).toDescriptor(false));
  const saved = player.encode(values);

  values.machine.states[0].x = 99;
  assert.deepEqual(plain(saved), descriptor);
  assert.deepEqual(plain(player.encode(player.decode())), { speed: 1, autoplay: null });
  for (const patch of [{}, { autoplay: null }, { autoplay: 7 }]) {
    assert.deepEqual(plain(player.encodeOverrides(player.decodeOverrides(patch))), patch);
  }
  assert.throws(() => player.decodeOverrides({ machine }), /Cannot override AnimationPlayer.machine/);
  assert.throws(() => player.decode({ speed: 0 }), /AnimationPlayer.speed/);
  for (const autoplay of [-1, 0, 'Idle']) assert.throws(() => player.decode({ autoplay }), /AnimationPlayer.autoplay/);

});

test('particle schema covers serialized fields and keeps compound settings atomic', () => {
  const { particleProperties } = particleSchema;
  const plain = value => JSON.parse(JSON.stringify(value));
  const props = sceneObjectModule.default.fromDescriptor(
    { id: 1, name: 'Emitter', components: ['ParticleSystem'] }, new Map([['ParticleSystem', {}]]),
  ).components.ParticleSystem;
  const full = plain(props.toDescriptor(false));
  assert.deepEqual(plain(particleProperties.encode(particleProperties.decode(full))), full);
  const patch = { startSize: full.startSize, shape: { cone: { angle: 0 } }, renderer: { enabled: false } };
  const decoded = particleProperties.decodeOverrides(patch);
  assert.deepEqual(plain(particleProperties.encodeOverrides(decoded)), patch);
  assert.notEqual(decoded.startSize.values[0].curve[0].points, full.startSize.values[0].curve[0].points);
  for (const invalid of [
    { maxPoints: 2.5 }, { duration: 0 }, { startDelay: -1 }, { shape: { type: 'unknown' } },
    { lifetime: { curve: [{ points: [] }] } }, { startSize: { values: [] } },
    { lifetimeColor: { color: { gradients: [] } } }, { renderer: { meshId: -1 } },
    { emissions: { bursts: [{ time: 0, cycles: 2, interval: 0, probability: 1 }] } },
  ]) assert.throws(() => particleProperties.decodeOverrides(invalid));
});

test('particle settings synchronize by field and detach nested live replacements', () => {
  const props = sceneObjectModule.default.fromDescriptor(
    { id: 1, name: 'Emitter', components: ['ParticleSystem'] },
    new Map([['ParticleSystem', { duration: 7, shape: { cone: { angle: 25 } } }]]),
  ).components.ParticleSystem;
  const live = props.emissions.runtime;
  const initial = live.settings;
  assert.equal(initial.duration, 7);
  const speed = { value: [2, 3] };
  live.update({ startSpeed: speed, shape: { cone: { angle: 0 } }, collision: { enabled: true } });
  speed.value[0] = 999;
  assert.equal(live.settings.startSpeed.value[0], 2);
  assert.ok(Object.isFrozen(live.settings.startSpeed.value));
  assert.equal(mobx.isObservable(live.settings), false);
  assert.equal(live.settings.startRotation, initial.startRotation);
  props.collision.dampen.replace(0.25, true);
  assert.equal(live.modules.collisionEnabled, true);
  assert.equal(live.modules.velocityRetention, 0.75);
  const current = live.settings;
  const modules = live.modules;
  assert.throws(() => live.update({ duration: 11, collision: { bounce: Infinity } }));
  assert.equal(live.modules, modules);
  assert.equal(live.settings, current);
  props.shape.cone.originRadius.replace(4, true);
  assert.equal(live.settings.shape.cone.originRadius, 4);
  assert.equal(live.settings.shape.cone.angle, 0);
  assert.equal(props.toDescriptor(false).shape.cone.angle, 25);
  const position = matrix.vec4.create();
  const direction = matrix.vec4.create();
  const sample = live.emitter.sampleShape;
  sample(() => 0, position, direction);
  assert.deepEqual([...position], [0, 0, 4, 1]);
  assert.deepEqual([...direction], [0, 1, 0, 0]);
  props.duration.replace(6, true);
  assert.equal(live.emitter.durationMs, 6000);
  assert.equal(live.emitter.sampleShape, sample);
  live.setMaterial(5);
  live.setMesh(9);
  assert.equal(live.settings.renderer.meshId, 9);
  live.setMesh();
  assert.equal(live.settings.renderer.meshId, undefined);
  assert.equal(live.settings.renderer.materialId, 5);
  props.resetRuntime();
  assert.equal(live.modules.collisionEnabled, false);
  assert.equal(live.modules.velocityRetention, 0.75);
  assert.equal(live.settings.shape.cone.angle, 25);
  live.emitter.sampleShape(() => 0, position, direction);
  assert.ok(Math.abs(direction[1] - Math.cos(25 * Math.PI / 180)) < 1e-6);
  assert.equal(live.settings.shape.cone.originRadius, 4);
  assert.equal(live.settings.renderer.materialId, undefined);
  const historical = [{ time: 0, count: { value: [1, 1] }, cycles: 2, interval: 0, probability: 1 }];
  props.applyModifications({ emissions: { bursts: historical } }, false, true);
  assert.equal(live.settings.emissions.bursts[0].interval, 0);
  assert.throws(() => live.replaceBursts(historical));
  assert.equal(live.settings.duration, 5);
  assert.equal(live.emitter.durationMs, 5000);
});

test('particle edits batch changed paths and keep the authored reset state separate', t => {
  const plain = value => JSON.parse(JSON.stringify(value));
  const props = sceneObjectModule.default.fromDescriptor(
    { id: 1, name: 'Emitter', components: ['ParticleSystem'] },
    new Map([['ParticleSystem', {
      renderer: { materialId: 5 }, emissions: { bursts: [
        { time: 0, cycles: 1, probability: 1, count: { value: [3, 3] } },
      ] },
    }]]),
  ).components.ParticleSystem;
  const runtime = props.emissions.runtime;
  const initial = runtime.settings;
  assert.deepEqual(plain(initial), plain(props.toDescriptor(false)));
  runtime.update({ startSpeed: { value: [17, 17] }, duration: 7 });
  const speed = runtime.samplers.startSpeed;
  const authoredSpeed = props.startSpeed.toDescriptor(false);
  const sync = t.mock.method(runtime, 'sync');
  const whole = t.mock.method(props, 'toDescriptor');
  const unrelated = t.mock.method(props.startSize, 'toDescriptor');

  mobx.runInAction(() => {
    props.duration.replace(9);
    props.duration.replace(initial.duration);
    props.startSpeed.update(authoredSpeed, true);
  });
  assert.equal(sync.mock.callCount(), 0, 'equal overrides and reverted changes must preserve live values');

  mobx.runInAction(() => {
    props.shape.cone.angle.replace(17);
    props.shape.cone.angle.replace(23);
    props.collision.dampen.replace(0.25);
    props.renderer.materialId.replace(undefined);
    props.emissions.bursts.get()[0].count.value[0] = 6;
    props.lifetimeSize.size.values[1].curve[0].points[0].y = 0.5;
  });
  assert.equal(sync.mock.callCount(), 1);
  const [patch] = sync.mock.calls[0].arguments;
  assert.deepEqual(Object.keys(patch).sort(), ['collision', 'emissions', 'lifetimeSize', 'renderer', 'shape']);
  assert.deepEqual(plain(patch.shape), { cone: { angle: 23 } });
  assert.ok(Object.hasOwn(patch.renderer, 'materialId'));
  assert.equal(runtime.renderer.materialId, undefined);
  assert.equal(runtime.settings.emissions.bursts[0].count.value[0], 6);
  assert.equal(runtime.settings.lifetimeSize.size.values[1].curve[0].points[0].y, 0.5);
  assert.equal(runtime.settings.duration, 7);
  assert.equal(runtime.samplers.startSpeed, speed);
  assert.equal(initial.emissions.bursts[0].count.value[0], 3);
  assert.equal(initial.renderer.materialId, 5);
  props.resetRuntime();
  assert.equal(whole.mock.callCount(), 0);
  assert.equal(unrelated.mock.callCount(), 0);
  assert.deepEqual(plain(runtime.settings), plain(props.toDescriptor(false)));
});

test('emissions schema uses live field paths and preserves sparse descriptors', () => {
  const { particleProperties: particles } = componentDefinitions;
  const plain = value => JSON.parse(JSON.stringify(value));
  const entry = particles.entries.find(field => field.id === 'ParticleSystem.emissions.rate');
  const disabled = { emissions: { enabled: false } };
  assert.deepEqual(plain(particles.encodeOverrides(particles.decodeOverrides(disabled))), disabled);
  assert.throws(() => particles.decode({ emissions: { enabled: 0 } }), /ParticleSystem.emissions.enabled/);
  assert.equal(entry.id, 'ParticleSystem.emissions.rate');
  assert.deepEqual([...entry.path], ['emissions', 'rate']);
  assert.ok(entry.animatable && entry.scriptReadable && entry.scriptWritable);
  assert.deepEqual(plain(particles.decode().emissions), { enabled: true, rate: 2, bursts: [] });
  assert.deepEqual(plain(particles.decodeOverrides({ emissions: {} })), {});
  const patch = { emissions: { rate: 0 } };
  assert.deepEqual(plain(particles.encodeOverrides(particles.decodeOverrides(patch))), patch);
  assert.throws(() => particles.decode(patch.emissions), /Unknown property/);
  assert.throws(() => particles.decode({ emissions: { rate: -1 } }), /ParticleSystem.emissions.rate/);
  const make = descriptor => sceneObjectModule.default.fromDescriptor(
    { id: 1, name: 'Emitter', components: ['ParticleSystem'] }, new Map([['ParticleSystem', descriptor]]),
  ).components.ParticleSystem;
  const emitter = make({ emissions: { rate: 13 }, duration: 4 });
  assert.equal(emitter.toDescriptor(false).emissions.rate, 13);
  assert.equal(emitter.toDescriptor(false).duration, 4);
  assert.throws(() => make({ emissions: { rate: -1 } }), /Expected number/);
  assert.throws(() => emitter.emissions.update({ rate: -1 }, true), /Expected number/);
  assert.equal(emitter.emissions.runtime.emissionRate, 13);
  emitter.emissions.rate.set(0, true);
  assert.deepEqual(plain(emitter.toDescriptor(true)), patch);
  emitter.emissions.runtime.emissionRate = 30;
  assert.deepEqual(plain(emitter.toDescriptor(true)), patch);
});

test('particle setters preserve omitted override flags and clear explicit false flags', () => {
  for (const [field, key, value] of [
    [new psValue.default(), 'valueType', 'Random'],
    [new PSValue3D(), 'style', 'Random'],
    [new PSColor(), 'style', 'Random'],
    [new PSColor(), 'color', [[0, 0, 0, 1], [1, 1, 1, 1]]],
  ]) {
    field[key] = { value, override: true };
    assert.equal(field.override, true);
    field[key] = { value };
    assert.ok(field.toDescriptor(true));
    field[key] = { value, override: false };
    assert.equal(field.override, false);
    assert.equal(field.toDescriptor(true), undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(field[key])), value);
  }
});

test('descriptor snapshots stay independent of live property, light, particle and gradient edits', () => {
  const property = new properties.Property([{ values: [1] }], []);
  const light = new LightProps();
  const scalar = new psValue.default();
  const axis = new PSValue3D();
  const color = new PSColor();
  const snapshots = [property, light, scalar, axis, color].map((field) => field.toDescriptor(false));
  const original = JSON.stringify(snapshots);
  mobx.runInAction(() => {
    property.get()[0].values[0] = 7;
    light.color[0] = 0;
    for (const field of [scalar, axis.values[0]]) {
      field.value[0] = 8;
      field.curveRange[1] = 9;
    }
    color.gradients[0].alphaKeys[0].position = 0.1;
    color.gradients[0].colorKeys[0].value[0] = 0;
  });
  assert.equal(JSON.stringify(snapshots), original);
});

test('Transform schema preserves atomic channels, zero scale and explicit disablement', () => {
  const schema = componentDefinitions.createPropertyRegistry().find('Transform');
  const fixed = schema.entries.find(field => field.path[0] === 'static');
  assert.ok(fixed.serializable && fixed.overridable && !fixed.animatable && !fixed.scriptWritable);
  assert.ok(schema.entries.every(field => field === fixed
    || (field.animatable && field.scriptReadable && field.scriptWritable)));
  assert.equal(schema.decode().static, false);
  assert.throws(() => schema.decode({ static: 1 }), /Transform.static/);
  const patch = { scale: [0, 1, -2], enabled: false, static: false };
  const sparse = schema.encodeOverrides(schema.decodeOverrides(patch));
  assert.deepEqual(JSON.parse(JSON.stringify(sparse)), patch);
  assert.throws(() => schema.decode({ translate: [1, 2] }), /Transform.translate/);
  assert.throws(() => schema.decode({ rotate: [NaN, 0, 0] }), /Transform.rotate/);
  assert.deepEqual([...schema.decode().scale], [1, 1, 1]);
});

function transformNode(id, transform = {}, extra = {}) {
  const components = { Transform: transform, ...extra };
  const object = sceneObjectModule.default.fromDescriptor(
    { id, name: 'Object', components: Object.keys(components) }, new Map(Object.entries(components)),
  );
  return new SceneNode.default(id, 1, object, { meshErrors: new Map() });
}

test('static membership and world revisions invalidate independently in the render graph', () => {
  const graph = new SceneGraph();
  const parent = transformNode(1, { static: true });
  const child = transformNode(2, { static: true });
  const other = transformNode(3);
  parent.addNode(child);
  graph.addNode(parent.renderNode);
  graph.addNode(other.renderNode);
  graph.updateTransforms();
  const rev = child.renderNode.worldRevision;
  assert.equal(child.renderNode.isStatic, true);
  parent.sceneObject.updateComponent('Transform', { static: false }, false);
  assert.equal(parent.renderNode.isStatic, false);
  assert.equal(child.renderNode.isStatic, true);
  parent.sceneObject.updateComponent('Transform', { static: true }, false);
  assert.equal(child.renderNode.worldRevision, rev);
  parent.sceneObject.updateComponent('Transform', { translate: [3, 0, 0] }, false);
  assert.equal(child.renderNode.isStatic, true);
  assert.equal(child.renderNode.worldRevision, rev + 1);
  assert.equal(child.transformRuntime.worldMatrix[12], 3);
  other.addNode(child);
  assert.equal(child.renderNode.isStatic, true);
  assert.equal(child.transformRuntime.worldMatrix[12], 0);
});

test('unchecked groups propagate motion independently of their own static flags', () => {
  const root = transformNode(1);
  const group = transformNode(2);
  const wall = transformNode(3, { static: true });
  const sibling = transformNode(4, { static: true });
  root.addNode(group);
  group.addNode(wall);
  root.addNode(sibling);
  assert.equal(wall.transformRuntime.isStatic, true);
  const pose = group.beginPosePreview();
  assert.equal(wall.transformRuntime.isStatic, false);
  assert.equal(sibling.transformRuntime.isStatic, true);
  root.transformRuntime.translateBy(1, 0, 0);
  pose.release();
  assert.equal(wall.transformRuntime.isStatic, false);
  assert.equal(sibling.transformRuntime.isStatic, false);
  group.transformRuntime.setScale(2, 1, 1);
  root.transformChanged();
  assert.equal(sibling.transformRuntime.isStatic, true);
  assert.equal(wall.transformRuntime.isStatic, false);
  group.resetRuntime();
  assert.equal(wall.transformRuntime.isStatic, true);
  root.renderNode.setTransformBound(true);
  assert.equal(wall.transformRuntime.isStatic, false);
  group.sceneObject.updateComponent('Transform', { static: true }, false);
  assert.equal(wall.transformRuntime.isStatic, false);
  root.renderNode.setTransformBound(false);
  assert.equal(wall.transformRuntime.isStatic, true);
});

test('world queries coalesce writes, skip unchanged branches and refresh cube bounds after a move', () => {
  const graph = new SceneGraph();
  const a = transformNode(1, { translate: [3, 0, 0] });
  const b = transformNode(2, { translate: [20, 0, 0] });
  const child = transformNode(3, { translate: [2, 0, 0] }, { Cube: {} });
  a.addNode(child);
  graph.addNode(a.renderNode);
  graph.addNode(b.renderNode);
  graph.updateTransforms();
  const nodes = [a, child, b].map(n => n.renderNode);
  const revisions = () => nodes.map(n => n.worldRevision);
  assert.deepEqual(revisions(), [1, 1, 1]);
  const live = child.transformRuntime;
  const matrixRef = live.worldMatrix;
  assert.equal(matrixRef[12], 5);
  const bounds = child.cubeWorldBounds;
  assert.deepEqual([...bounds.min], [4.5, -0.5, -0.5]);
  a.transformRuntime.setPosition(3, 0, 0);
  live.setScale(1, 1, 1);
  live.setRotation(0, 0, 0);
  graph.updateTransforms();
  assert.deepEqual(revisions(), [1, 1, 1]);
  a.transformRuntime.translateBy(1, 0, 0);
  a.transformRuntime.translateBy(1, 0, 0);
  live.translateBy(1, 0, 0);
  assert.equal(live.worldMatrix[12], 8);
  assert.equal(live.worldInverse[12], -8);
  assert.equal(live.worldMatrix, matrixRef);
  graph.updateTransforms();
  assert.deepEqual(revisions(), [2, 2, 1]);
  a.transformRuntime.setScale(-2, 3, 1);
  graph.updateTransforms();
  assert.equal(matrixRef[12], -1);
  assert.equal(child.cubeWorldBounds, bounds);
  assert.deepEqual([...bounds.min], [-2, -1.5, -0.5]);
  assert.deepEqual([...bounds.max], [0, 1.5, 0.5]);
  a.transformRuntime.setRotation(0, 0, Math.PI / 2);
  assert.ok(Math.abs(child.cubeWorldBounds.min[0] - 3.5) < 1e-5);
  assert.ok(Math.abs(child.cubeWorldBounds.max[1] + 5) < 1e-5);
  b.addNode(child);
  assert.equal(live.worldMatrix[12], 23);
  assert.equal(child.cubeWorldBounds.min[0], 22.5);
  child.detachSelf();
  assert.equal(live.worldMatrix[12], 3);
  b.addNode(child);
  graph.updateTransforms();
  b.transformRuntime.setPosition(-6, 0, 0);
  graph.updateTransforms();
  assert.equal(matrixRef[12], -3);
});

test('post transforms participate in picking and singular parents invalidate the inverse until restored', () => {
  const Drawable = load('src/Renderer/Drawables/DrawableComponent.ts', {
    './Component': { default: class {} }, '../Types': rendererTypes, 'wgpu-matrix': matrix,
  }).default;
  const parent = transformNode(1);
  const node = transformNode(2);
  parent.addNode(node);
  const post = matrix.mat4.translation([4, 0, 0]);
  node.renderNode.addPostTransform(post);
  post[12] = 100;
  let queries = 0;
  const mesh = { hitTest(origin) {
    queries++;
    assert.equal(origin[0], 0);
    return { t: 1, point: matrix.vec4.create(0, 0, 0, 1) };
  } };
  node.renderNode.addComponent(new Drawable(mesh, { color: new Float32Array(4) }));
  const pick = () => node.renderNode.modelHitTest(matrix.vec4.create(4, 0, 1, 1), matrix.vec4.create(0, 0, -1, 0));
  assert.equal(pick().point[0], 4);
  parent.transformRuntime.setScale(0, 2, 1);
  assert.equal(node.transformRuntime.worldInverse, undefined);
  assert.equal(node.renderNode.inverseTransform.every(Number.isFinite), true);
  assert.equal(pick(), null);
  assert.equal(queries, 1);
  parent.transformRuntime.setScale(1, 1, 1);
  assert.equal(pick().point[0], 4);
  assert.equal(queries, 2);
});

test('manual particle matrices retain billboard rotation and size across scene updates', () => {
  const graph = new SceneGraph();
  const billboard = new renderNodes.default(true);
  graph.addNode(billboard);
  billboard.beginBillboard(graph.rootRenderNode.transform, matrix.vec4.create(2, 3, 4, 1));
  matrix.mat4.scale(billboard.transform, [2, 3, 4], billboard.transform);
  billboard.finishTransform();
  graph.updateTransforms();
  assert.equal(billboard.transform[0], 2);
  assert.equal(billboard.inverseTransform[0], 0.5);
  assert.equal(billboard.inverseTransform[12], -1);
  billboard.beginBillboard(graph.rootRenderNode.transform, matrix.vec4.create(2, 3, 4, 1));
  matrix.mat4.scale(billboard.transform, [1, 0, 1], billboard.transform);
  billboard.finishTransform();
  assert.equal(billboard.invertible, false);
  assert.ok(billboard.inverseTransform.every(Number.isFinite));
});

test('sparse transform tracks mask only keyed axes while paused and reset live state on stop', async () => {
  const node = transformNode(1, { static: true, translate: [3, 4, 5] }, {
    AnimationPlayer: { autoplay: 1 },
  });
  const track = (property, axis, value) => ({
    target: { component: 'Transform', property, nodeId: null, instancePath: [] },
    channels: { [axis]: [{ time: 0, value, interpolation: 'linear' }] },
  });
  const clip = { duration: 2, tracks: [track('translate', 'x', 7), track('rotate', 'z', 2), track('scale', 'y', 3)] };
  const playback = new playbackModule.default(node, { find: () => ({ clip }) });
  const live = node.transformRuntime;
  assert.equal(live.isStatic, true);
  live.setPosition(100, 0, 0);
  playback.seek(0);
  assert.equal(live.isStatic, false);
  assert.deepEqual([...live.position], [3, 4, 5]);
  live.setPosition(9, 10, 11);
  live.setRotation(1, 2, 3);
  live.setScale(4, 5, 6);
  const verify = () => {
    assert.deepEqual([...node.renderNode.translate], [7, 10, 11]);
    assert.deepEqual([...node.renderNode.angles], [1, 2, 2]);
    assert.deepEqual([...node.renderNode.scale], [4, 3, 6]);
  };
  verify();
  playback.play();
  await playback.frame(1000, { updateTransforms() {}, particleSystems: new Set() }, async () => {});
  verify();
  playback.control(node.sceneObject.components.AnimationPlayer, 'stop');
  assert.deepEqual([...node.renderNode.translate], [9, 10, 11]);
  assert.deepEqual([...node.renderNode.angles], [1, 2, 3]);
  assert.deepEqual([...node.renderNode.scale], [4, 5, 6]);
  playback.stop();
  assert.equal(live.isStatic, true);
  assert.deepEqual([...live.position], [3, 4, 5]);
  assert.deepEqual([...node.renderNode.scale], [1, 1, 1]);
  assert.deepEqual([...node.renderNode.angles], [0, 0, 0]);
});

test('zero scale survives construction and rebuild and transform writes leave the name alone', () => {
  const descriptor = { scale: [0, 2, 0] };
  const object = sceneObjectModule.default.fromDescriptor(
    { id: 1, name: 'Scaled', components: ['Transform'] }, new Map([['Transform', descriptor]]),
  );
  const transform = object.components.Transform;
  assert.deepEqual([...transform.scale.get()], descriptor.scale);
  object.updateComponent('Transform', {}, false, true);
  assert.deepEqual([...transform.scale.get()], [1, 1, 1]);
  object.updateComponent('Transform', descriptor, false, true);
  assert.deepEqual([...transform.toDescriptor(false).scale], descriptor.scale);
  const scene = new PropertyScene(1);
  const node = new SceneNode.default(1, 2, object, scene);
  scene.root = node;
  node.transformRuntime.setPosition(7, 8, 9);
  object.updateComponent('Transform', { scale: [0, 3, 0] }, true);
  assert.deepEqual([...node.renderNode.scale], [0, 3, 0]);
  assert.deepEqual([...node.renderNode.translate], [7, 8, 9], 'Scale sync must preserve live position');
  assert.deepEqual(JSON.parse(JSON.stringify(transform.toDescriptor(true))), { scale: [0, 3, 0] });
  assert.equal(object.name.get(), 'Scaled');
  assert.equal(object.name.override, false);
});

// Exercise the Inspector callbacks with real scene objects and no browser or WebGPU context.
function inspectorModules(showPresets = false) {
  const hooks = {
    ...require('react'),
    useMemo: (create) => create(),
    useLayoutEffect: () => {},
    useId: () => 'light-test-',
    useState: (initial) => [showPresets ? { x: 0, y: 0 } : initial, () => {}],
  };
  const react = { ...hooks, default: hooks };
  const observer = { observer: (component) => component };
  const binding = load('src/Inspector/Fields/Binding.ts', { react });
  const metadata = load('src/Inspector/Fields/Metadata.ts', { '../../Properties/Editing': editing });
  const fields = load('src/Inspector/Fields/LightFields.ts', {
    './Metadata': metadata, '../../Properties/Components': componentDefinitions,
    '../../Properties/Editing': editing, '../../Renderer/Types': rendererTypes,
  });
  const controls = load('src/Inspector/Fields/Controls.tsx', {
    react, 'mobx-react-lite': observer, './Binding': binding,
    '../../Color/ColorPicker': { default: 'color-picker' },
    '../NumberInput': { default: 'number-input' },
    '../Property': { default: 'property-label' },
  });
  return {
    react, 'mobx-react-lite': observer, './Fields/Binding': binding,
    './Fields/Controls': controls, './Fields/LightFields': fields,
    './Fields/ComponentFields': load('src/Inspector/Fields/ComponentFields.ts', {
      './Metadata': metadata, '../../Properties/Editing': editing, '../../Renderer/Types': rendererTypes,
    }),
    '../Renderer/Types': rendererTypes, './Inspector.module.scss': { default: {} },
    './Property': { default: 'property-label' },
  };
}

function inspectorElements(root) {
  const elements = [];
  function collect(element) {
    if (Array.isArray(element)) element.forEach(collect);
    else if (typeof element?.type === 'function') collect(element.type(element.props));
    else if (element?.props) {
      elements.push(element);
      collect(element.props.children);
    }
  }
  collect(root);
  return elements;
}

function lightControls(sceneNode, showPresets = false) {
  const Inspector = load('src/Inspector/Light.tsx', {
    ...inspectorModules(showPresets),
    '../ContextMenu/ContextMenu': { default: 'preset-menu' },
    '../State/store': { useStores: () => ({ mainView: { hasPointShadowSlot: () => true } }) },
  }).default;
  const elements = inspectorElements(Inspector({ sceneNode, lightProps: sceneNode.sceneObject.components.Light }));
  return type => elements.filter(element => element.type === type).map(element => element.props);
}

test('property gestures isolate preview, cancellation, validation, commit and replay', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Property gestures');
    const original = [1, 1, 1, 1];
    await db.query("insert into components(scene_object_id,type,props) values ($1,'Light',$2)",
      [main.objectId, JSON.stringify({ color: original })]);
    const scene = await PropertyScene.fromDescriptor(main);
    const node = scene.root;
    const light = node.sceneObject.components.Light;
    const saved = async () => (await db.query('select props from components where scene_object_id=$1',
      [main.objectId])).rows[0].props;
    const begin = () => scene.beginPropertyEdit(node, editing.lightTarget(light, 'color'));
    const invalid = scene.beginPropertyEdit(node, editing.lightTarget(light, 'spotInnerAngle'));
    assert.equal(invalid.preview(light.spotOuterAngle + 1), false);
    invalid.commit();
    let writes = 0;
    const enqueue = scene.saves.enqueue;
    scene.saves.enqueue = (...args) => { writes++; return enqueue.apply(scene.saves, args); };
    const edit = begin();
    const first = [0.4, 0, 0.3, 1];
    assert.equal(edit.preview(first), true);
    first[0] = 1;
    assert.equal(edit.preview([0, Infinity, 1, 1]), false);
    assert.equal(edit.preview([1, 2]), false);
    await delay(300);
    await scene.pendingSaves;
    assert.equal(writes, 0);
    assert.deepEqual(await saved(), { color: original });
    assert.deepEqual([...light.color], [0.4, 0, 0.3, 1]);
    edit.cancel();
    edit.commit();
    assert.deepEqual([...light.color], original);
    assert.equal(scene.canUndoScene, false);
    const noop = begin();
    noop.preview(first);
    noop.preview(original);
    noop.commit();
    assert.equal(writes, 0);
    const next = begin();
    next.preview(first);
    const color = [0, 0.2, 0.8, 1];
    next.preview(color);
    next.commit();
    next.commit();
    assert.equal(next.preview(first), false);
    await scene.pendingSaves;
    assert.equal(writes, 1);
    assert.deepEqual(await saved(), { color });
    await scene.stepSceneHistory('undo');
    assert.deepEqual([...light.color], original);
    assert.equal(scene.canUndoScene, false);
    await scene.stepSceneHistory('redo');
    assert.deepEqual([...light.color], color);
    assert.deepEqual(await saved(), { color });
  } finally {
    await db.end();
  }
});

test('failed property writes restore the confirmed value without overwriting a newer preview or commit', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Property failures');
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2)",
      [main.objectId, JSON.stringify({ emissions: { rate: 12 } })]);
    const scene = await PropertyScene.fromDescriptor(main);
    const node = scene.root;
    const field = node.sceneObject.components.ParticleSystem.emissions.rate;
    const begin = () => scene.beginPropertyEdit(node, {
      componentType: 'ParticleSystem', path: ['emissions', 'rate'], field, defaultValue: 2,
    });
    const check = rate => {
      assert.equal(field.get(), rate);
      assert.equal(node.particleRuntime.emissionRate, rate);
    };
    const persist = scene.persistComponentProperties.bind(scene);
    let reject = true;
    scene.persistComponentProperties = async (...args) => {
      if (reject) {
        reject = false;
        throw new Error('Rejected test write');
      }
      return persist(...args);
    };
    const failed = begin();
    assert.equal(failed.preview(-1), false);
    failed.preview(7);
    failed.commit();
    await scene.pendingSaves;
    check(12);
    assert.match(scene.saveErrors.get('component-property-edit'), /Rejected test write/);
    assert.equal(scene.canUndoScene, false);
    for (const commit of [false, true]) {
      reject = true;
      const older = begin();
      older.preview(8);
      older.commit();
      const newer = begin();
      newer.preview(0);
      if (commit) newer.commit();
      await scene.pendingSaves;
      check(0);
      if (!commit) {
        newer.cancel();
        check(12);
      }
    }
    assert.equal(scene.saveErrors.size, 0);
    await scene.stepSceneHistory('undo');
    check(12);
    assert.equal(scene.canUndoScene, false);
    await scene.stepSceneHistory('redo');
    check(0);
  } finally {
    await db.end();
  }
});

test('shared properties observe callbacks only while attached and keep replacements silent', t => {
  const reactions = t.mock.method(mobx, 'reaction');
  const field = new properties.PSNumber(2);
  const changes = [];
  field.replace(3);
  assert.equal(reactions.mock.callCount(), 0);
  field.onChange = () => changes.push(field.get());
  field.set(4);
  field.onChange = () => changes.push(-field.get());
  field.set(5);
  assert.equal(reactions.mock.callCount(), 1);
  mobx.runInAction(() => field.replace(6));
  field.set(7);
  field.onChange = undefined;
  field.set(8);
  assert.equal(mobx.getObserverTree(field, 'override').observers?.length ?? 0, 0);
  field.onChange = () => changes.push(field.get());
  field.set(9);
  assert.deepEqual(changes, [4, -5, -7, 9]);
});

test('material save errors stay isolated by ID and clear on successful retry', async () => {
  const requests = [];
  const { materialManager } = load('src/Renderer/Materials/MaterialManager.ts', {
    '../shaders/descriptors/StandardPbr': load('src/Renderer/shaders/descriptors/StandardPbr.ts'),
    '../../State/SaveQueue': load('src/State/SaveQueue.ts'),
    '../../Http/src': { default: { patch: async (url, body) => {
      requests.push([url, body.shaderId]);
      return { ok: requests.length > 1, errorMessage: async () => 'Rejected material' };
    } } },
  });
  const item = { id: 1, shaderId: 7, properties: [] };
  const first = materialManager.saveItem(item);
  item.shaderId = 8;
  await materialManager.saveItem({ ...item, id: 2 });
  await first;
  assert.match(materialManager.getSaveError(1), /Rejected material/);
  assert.equal(materialManager.getSaveError(2), undefined);
  await materialManager.saveItem(item);
  assert.equal(materialManager.getSaveError(1), undefined);
  assert.deepEqual(requests, [['/api/materials/1', 7], ['/api/materials/2', 8], ['/api/materials/1', 8]]);
});

test('live writes bypass authoring reactions, component snapshots and scene saves', t => {
  const reactions = t.mock.method(mobx, 'reaction');
  const make = components => sceneObjectModule.default.fromDescriptor(
    { id: 1, name: 'Probe', components }, new Map(components.map(type => [type, {}])),
  );
  const registrations = components => {
    const before = reactions.mock.callCount();
    make(components);
    return reactions.mock.callCount() - before;
  };
  assert.equal(registrations([]), 0);
  for (const type of ['Transform', 'Light', 'Cube', 'AnimationPlayer', 'ParticleSystem']) {
    const count = registrations([type]);
    assert.equal(count, type === 'ParticleSystem' ? 1 : 0, type);
    t.diagnostic(type + ' default construction reaction registrations: ' + count);
  }

  const object = make(['Transform', 'ParticleSystem']);
  const scene = new PropertyScene(1);
  const node = new SceneNode.default(1, 1, object, scene);
  scene.root = node;
  const transform = object.components.Transform;
  const particles = object.components.ParticleSystem;
  const snapshots = t.mock.method(particles, 'toDescriptor');
  const transforms = t.mock.method(transform, 'toDescriptor');
  const saves = t.mock.method(scene.saves, 'enqueue');
  const resolve = t.mock.method(node, 'getTopLevelModifierNode');
  const before = reactions.mock.callCount();
  const probe = new mobx.Reaction('live access', () => {}, error => { throw error; });
  try {
    probe.track(() => {
      for (let i = 1; i <= 100; i++) {
        node.transformRuntime.setPosition(i, 2, 3);
        node.particleRuntime.emissionRate = i;
        assert.equal(node.transformRuntime.worldMatrix[12], i);
        assert.equal(node.particleRuntime.emissionRate, i);
      }
    });
    assert.deepEqual(mobx.getDependencyTree(probe).dependencies ?? [], []);
  } finally {
    probe.dispose();
  }
  assert.equal(reactions.mock.callCount(), before);
  for (const method of [snapshots, transforms, saves, resolve]) assert.equal(method.mock.callCount(), 0, method.name);
  assert.equal(particles.emissions.rate.get(), 2);
  assert.deepEqual([...transform.translate.get()], [0, 0, 0]);

  // Replacing observable authoring data must not recreate autosave reactions.
  object.updateComponent('Transform', { enabled: false, translate: [1, 2, 3], rotate: [0, 1, 0], scale: [0, 2, 3] }, false);
  assert.equal(node.renderNode.enabled, false);
  assert.deepEqual([...node.renderNode.translate], [1, 2, 3]);
  assert.deepEqual([...node.renderNode.angles], [0, 1, 0]);
  assert.deepEqual([...node.renderNode.scale], [0, 2, 3]);
  assert.equal(reactions.mock.callCount(), before);
  assert.equal(transforms.mock.callCount(), 0);
  assert.equal(saves.mock.callCount(), 0);

  // Silent changes must reach the emitter without reading unrelated fields.
  const speed = t.mock.method(particles.startSpeed, 'toDescriptor');
  particles.emissions.rate.replace(17);
  assert.equal(node.particleRuntime.emissionRate, 17);
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(snapshots.mock.callCount(), 0);
  assert.equal(speed.mock.callCount(), 0);
  assert.equal(reactions.mock.callCount(), before);
  t.diagnostic('Silent rate edit: ' + snapshots.mock.callCount() + ' particle snapshots, '
    + (reactions.mock.callCount() - before) + ' reaction registrations');

  particles.emissions.replaceBursts([{ time: 0, cycles: 1, interval: 1, probability: 1 }]);
  const count = particles.emissions.bursts.get()[0].count;
  count.curve[0].updatePoint(0, { ...count.curve[0].points[0], y: 0.5 }, false);
  particles.startColor.gradients[0].alphaChange(0, 0);
  assert.equal(node.particleRuntime.settings.emissions.bursts[0].count.curve[0].points[0].y, 0.5);
  assert.equal(node.particleRuntime.settings.startColor.gradients[0].alphaKeys[0].value, 0);
  assert.equal(reactions.mock.callCount(), before);
  assert.equal(snapshots.mock.callCount(), 0);
  assert.equal(saves.mock.callCount(), 0);
});

// Hold exactly one request. Restore the real method as soon as it starts so
// subsequent writes and history replay exercise the temporary database.
function delayFailure(scene, method) {
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const original = scene[method];
  scene[method] = () => {
    scene[method] = original;
    started.resolve();
    return gate.promise;
  };
  return { ready: started.promise, reject: () => gate.reject(new Error('Rejected mixed write')) };
}

for (const inherited of [false, true]) {
  test(`transform saves preserve newer viewport edits on ${inherited ? 'instances' : 'definitions'}`,
    { timeout: 15000 }, async t => {
      const db = new Client({
        host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
        user: process.env.DB_USER, database: process.env.DB_DATABASE,
      });
      await db.connect();
      t.after(() => db.end());
      const source = await createScene(db, 'Transform source');
      const world = inherited ? await createScene(db, 'Transform placements') : source;
      await db.query("insert into components(scene_object_id,type,props) values ($1,'Transform',$2)",
        [source.objectId, JSON.stringify({ translate: [1, 2, 3] })]);
      const scene = await PropertyScene.fromDescriptor(world);
      if (inherited) {
        await scene.instantiatePrefab(source.id, scene.root);
        await scene.instantiatePrefab(source.id, scene.root);
      }
      const node = inherited ? scene.root.children[0] : scene.root;
      const state = n => {
        const fields = n.sceneObject.components.Transform;
        return [[...n.transformRuntime.position], fields.translate.override,
          [...n.transformRuntime.rotation], fields.rotate.override, [...n.transformRuntime.scale], fields.scale.override];
      };
      const original = state(node);
      const saved = async () => {
        const loaded = await PropertyScene.fromDescriptor(world);
        if (!inherited) return state(loaded.root);
        const others = loaded.root.children.filter(n => n.actualNodeId !== node.actualNodeId);
        assert.equal(others.length, 1);
        assert.deepEqual(state(others[0]), original);
        return state(loaded.root.children.find(n => n.actualNodeId === node.actualNodeId));
      };
      const history = scene.sceneUndo.length;
      const writes = t.mock.method(Http.default, inherited ? 'put' : 'patch');
      const failed = delayFailure(scene, inherited ? 'persistOverrideEdit' : 'persistTransform');
      scene.setTransformAxis(node, 'translate', 0, 42);
      scene.finishTransformAxis(node, 'translate', 0);
      const pending = scene.pendingSaves;
      await failed.ready;
      // Reading pendingSaves again would commit this in-progress viewport drag.
      const angles = [0, 0.25, 0];
      scene.setTransformRotation(node, angles);
      failed.reject();
      await pending;
      const rotated = [[1, 2, 3], false, angles, inherited, [1, 1, 1], false];
      assert.ok(scene.saveErrors.has('transform-edit'));
      assert.deepEqual(state(node), rotated);
      assert.deepEqual(await saved(), original);
      assert.equal(scene.sceneUndo.length, history);
      scene.finishTransformRotation(node);
      await scene.pendingSaves;
      assert.equal(scene.saveErrors.size, 0);
      assert.deepEqual(await saved(), rotated);
      assert.equal(scene.sceneUndo.length, history + 1);
      await scene.stepSceneHistory('undo');
      assert.deepEqual(await saved(), original);
      await scene.stepSceneHistory('redo');
      assert.deepEqual(await saved(), rotated);
      assert.equal(writes.mock.callCount(), 3, 'Only the rotation, Undo and Redo should persist');

      // Commit an Inspector axis while an older viewport position save is in flight.
      // The scale edit must survive rollback without resurrecting the position.
      const rejected = delayFailure(scene, inherited ? 'persistOverrideEdit' : 'persistTransform');
      scene.setTransformPosition(node, [8, 9, 10]);
      scene.finishTransformPosition(node);
      await rejected.ready;
      scene.setTransformAxis(node, 'scale', 0, 0);
      scene.finishTransformAxis(node, 'scale', 0);
      assert.equal(node.renderNode.scale[0], 0);
      rejected.reject();
      await scene.pendingSaves;
      const scaled = [[1, 2, 3], false, angles, inherited, [0, 1, 1], inherited];
      assert.deepEqual(state(node), scaled);
      assert.deepEqual(await saved(), scaled);
      assert.equal(scene.sceneUndo.length, history + 2);
      await scene.stepSceneHistory('undo');
      assert.deepEqual(await saved(), rotated);
      await scene.stepSceneHistory('redo');
      assert.deepEqual(await saved(), scaled);
      assert.equal(writes.mock.callCount(), 6, 'Only the scale change, Undo and Redo should follow');
    });

  async function withParticles(run) {
    const db = new Client({
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
      user: process.env.DB_USER, database: process.env.DB_DATABASE,
    });
    await db.connect();
    try {
      const source = await createScene(db, 'Particle field edits');
      const world = inherited ? await createScene(db, 'Particle placements') : source;
      await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2)",
        [source.objectId, JSON.stringify({ emissions: { rate: 12 } })]);
      const scene = await PropertyScene.fromDescriptor(world);
      if (inherited) {
        await scene.instantiatePrefab(source.id, scene.root);
        await scene.instantiatePrefab(source.id, scene.root);
      }
      await scene.pendingSaves;
      const loaded = await PropertyScene.fromDescriptor(world);
      const node = inherited ? loaded.root.children[0] : loaded.root;
      await run(loaded, node, world);
    } finally {
      await db.end();
    }
  }

  const scope = inherited ? 'instances' : 'definitions';
  test(`direct particle mutations update runtime without saving or recording history on ${scope}`, async t => {
    await withParticles(async (scene, node, world) => {
      const writes = t.mock.method(scene.saves, 'enqueue');
      const { emissions, duration } = node.sceneObject.components.ParticleSystem;
      const originalDuration = duration.get();
      emissions.rate.set(11, inherited);
      emissions.bursts.set([emissions.createBurst()], inherited);
      emissions.enabled.set(false, inherited);
      duration.set(originalDuration + 1, inherited);
      await scene.pendingSaves;
      assert.equal(node.particleRuntime.emissionRate, 11);
      assert.equal(node.particleRuntime.emissionsEnabled, false);
      assert.equal(node.particleRuntime.samplers.bursts.length, 1);
      assert.equal(node.particleRuntime.settings.duration, originalDuration + 1);
      node.particleRuntime.update({ duration: originalDuration });
      node.resetRuntime();
      assert.equal(node.particleRuntime.settings.duration, originalDuration + 1);
      assert.equal(writes.mock.callCount(), 0);
      assert.equal(scene.canUndoScene, false);
      assert.equal(scene.canRedoScene, false);
      const loaded = await PropertyScene.fromDescriptor(world);
      const current = inherited ? loaded.root.children.find(n => n.actualNodeId === node.actualNodeId) : loaded.root;
      assert.equal(current.particleRuntime.emissionRate, 12);
      assert.equal(current.particleRuntime.emissionsEnabled, true);
      assert.equal(current.particleRuntime.samplers.bursts.length, 0);
      assert.equal(current.particleRuntime.settings.duration, originalDuration);
      assert.equal(current.sceneObject.components.ParticleSystem.hasOverrides, false);
    });
  });

  test(`field-only particle saves isolate previews and rejected edits on ${scope}`, { timeout: 15000 }, async t => {
    await withParticles(async (scene, node, world) => {
      const { emissions } = node.sceneObject.components.ParticleSystem;
      const target = { componentType: 'ParticleSystem', path: ['emissions', 'rate'], field: emissions.rate, defaultValue: 2 };
      const setRate = value => scene.setComponentProperty(node, { ...target, grouping: 'typing' }, value);
      const writes = t.mock.method(Http.default, inherited ? 'put' : 'patch');
      const burstField = {
        get: () => emissions.bursts.toDescriptor(false),
        get override() { return emissions.bursts.override; },
        replace: (rows, override) => emissions.replaceBursts(rows, override),
      };
      const bursts = count => {
        const rows = Array.from({ length: count }, () => emissions.createBurst());
        scene.setComponentProperty(node, {
          componentType: 'ParticleSystem', path: ['emissions', 'bursts'], field: burstField, grouping: 'discrete',
        }, PSBursts.describe(rows));
      };
      const writer = inherited ? 'persistOverrideEdit' : 'persistComponentProperties';
      const saved = async () => {
        const loaded = await PropertyScene.fromDescriptor(world);
        const current = inherited ? loaded.root.children.find(n => n.actualNodeId === node.actualNodeId) : loaded.root;
        const fields = current.sceneObject.components.ParticleSystem.emissions;
        return [current.particleRuntime.emissionRate, fields.rate.override, fields.bursts.get().length];
      };
      const failField = delayFailure(scene, writer);
      setRate(90);
      const writing = scene.pendingSaves;
      await failField.ready;
      bursts(1);
      failField.reject();
      await writing;
      await scene.pendingSaves;
      assert.equal(node.particleRuntime.emissionRate, 12);
      assert.deepEqual(await saved(), [12, false, 1], 'a burst save must not resurrect a rejected rate');
      assert.equal(writes.mock.callCount(), 1);
      const [url, body] = writes.mock.calls[0].arguments;
      if (inherited) assert.deepEqual(Object.keys(body.change.value.emissions), ['bursts']);
      else {
        assert.match(url, /\/components\/ParticleSystem\/property$/);
        assert.deepEqual([...body.path], ['emissions', 'bursts']);
      }

      setRate(0);
      bursts(2);
      await scene.pendingSaves;
      assert.deepEqual(await saved(), [0, inherited, 2]);
      const edit = scene.beginPropertyEdit(node, target);
      edit.preview(42);
      bursts(3);
      await scene.pendingSaves;
      assert.deepEqual(await saved(), [0, inherited, 3], 'a burst edit must never save a rate preview');
      // Starting another explicit field edit cancels the open preview.
      assert.equal(node.particleRuntime.emissionRate, 0);
      edit.cancel();
      assert.equal(node.particleRuntime.emissionRate, 0);

      const failBursts = delayFailure(scene, writer);
      bursts(4);
      await failBursts.ready;
      setRate(7);
      failBursts.reject();
      await scene.pendingSaves;
      assert.equal(emissions.bursts.get().length, 3);
      assert.equal(node.particleRuntime.emissionRate, 7);
      assert.deepEqual(await saved(), [7, inherited, 3]);
      await scene.stepSceneHistory('undo');
      assert.deepEqual(await saved(), [0, inherited, 3]);
      await scene.stepSceneHistory('redo');
      assert.deepEqual(await saved(), [7, inherited, 3]);
      const rejectBursts = delayFailure(scene, writer);
      bursts(4);
      await rejectBursts.ready;
      const preview = scene.beginPropertyEdit(node, target);
      preview.preview(31);
      rejectBursts.reject();
      await scene.pendingSaves;
      assert.equal(node.particleRuntime.emissionRate, 31);
      assert.equal(emissions.bursts.get().length, 3);
      preview.cancel();
      assert.equal(node.particleRuntime.emissionRate, 7);

      const rejectOlder = delayFailure(scene, writer);
      setRate(10);
      void scene.pendingSaves;
      await rejectOlder.ready;
      setRate(11);
      rejectOlder.reject();
      await scene.pendingSaves;
      assert.deepEqual(await saved(), [11, inherited, 3], 'a later edit to the same field wins');
      assert.equal(node.particleRuntime.emissionRate, 11);

      const rejectFirst = delayFailure(scene, writer);
      bursts(5);
      await rejectFirst.ready;
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: ['emissions', 'enabled'], field: emissions.enabled, grouping: 'discrete',
      }, false);
      rejectFirst.reject();
      await scene.pendingSaves;
      assert.equal(emissions.enabled.get(), false);
      assert.equal(emissions.bursts.get().length, 3);
      assert.deepEqual(await saved(), [11, inherited, 3]);

      const reloaded = await PropertyScene.fromDescriptor(world);
      const local = inherited ? reloaded.root.children.find(n => n.actualNodeId === node.actualNodeId) : reloaded.root;
      assert.equal(local.particleRuntime.emissionsEnabled, false);
      assert.equal(local.sceneObject.components.ParticleSystem.emissions.enabled.override, inherited);
      if (inherited) {
        const sibling = reloaded.root.children.find(n => n.actualNodeId !== node.actualNodeId);
        assert.equal(sibling.particleRuntime.emissionRate, 12);
        assert.equal(sibling.particleRuntime.emissionsEnabled, true);
      }
    });
  });
}

test('prefab property edits merge nested fields, restore inherited flags on failure and isolate placements', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Property placements');
    const prefab = await createScene(db, 'Emitter');
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2)",
      [prefab.objectId, JSON.stringify({ emissions: { rate: 12 } })]);
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [node, sibling] = scene.root.children;
    const emissions = node.sceneObject.components.ParticleSystem.emissions;
    const saved = async () => (await db.query(
      'select scene_object from node_modifications where scene_id=$1 and node_id=$2',
      [main.id, node.actualNodeId],
    )).rows[0]?.scene_object?.ParticleSystem;
    const begin = () => scene.beginPropertyEdit(node, {
      componentType: 'ParticleSystem', path: ['emissions', 'rate'], field: emissions.rate, defaultValue: 2,
    });
    const cancelled = begin();
    cancelled.preview(0);
    assert.equal(node.particleRuntime.emissionRate, 0);
    assert.equal(emissions.rate.override, false);
    assert.equal(sibling.particleRuntime.emissionRate, 12);
    cancelled.cancel();
    await scene.pendingSaves;
    assert.equal(await saved(), undefined);
    const original = scene.persistOverrideEdit;
    scene.persistOverrideEdit = async () => { throw new Error('Rejected override'); };
    const failed = begin();
    failed.preview(9);
    failed.commit();
    await scene.pendingSaves;
    assert.equal(emissions.rate.override, false);
    assert.equal(node.particleRuntime.emissionRate, 12);
    assert.equal(await saved(), undefined);
    scene.persistOverrideEdit = original;
    scene.setComponentProperty(node, {
      componentType: 'ParticleSystem', path: ['emissions', 'enabled'], field: emissions.enabled,
      defaultValue: true, grouping: 'discrete',
    }, false);
    const committed = begin();
    committed.preview(3);
    committed.preview(0);
    committed.commit();
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.deepEqual(await saved(), { emissions: { enabled: false, rate: 0 } });
    await scene.stepSceneHistory('undo');
    assert.deepEqual(await saved(), { emissions: { enabled: false } });
    assert.equal(node.particleRuntime.emissionRate, 12);
    assert.equal(emissions.rate.override, false);
    await scene.stepSceneHistory('redo');
    assert.equal(node.particleRuntime.emissionRate, 0);
    assert.equal(emissions.rate.override, true);
    const equal = begin();
    equal.preview(12);
    equal.commit();
    await scene.pendingSaves;
    assert.deepEqual(await saved(), { emissions: { enabled: false, rate: 12 } });
    scene.persistOverrideEdit = async () => { throw new Error('Rejected edit of a local value'); };
    const rejected = begin();
    rejected.preview(8);
    rejected.commit();
    await scene.pendingSaves;
    scene.persistOverrideEdit = original;
    assert.equal(emissions.rate.override, true);
    assert.equal(node.particleRuntime.emissionRate, 12);
    assert.deepEqual(await saved(), { emissions: { enabled: false, rate: 12 } });
    await scene.revertOverride(node, node.modifierNode, 'ParticleSystem', 'emissions.rate');
    assert.deepEqual(await saved(), { emissions: { enabled: false } });
    assert.equal(emissions.rate.override, false);
  } finally {
    await db.end();
  }
});

test('inherited Light Inspector edits persist sparse fields and replay independently across placements', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Light edits');
    const prefab = await createScene(db, 'Lamp');
    const original = { color: [1, 1, 1, 1], ...LIGHT_DEFAULT_ATTENUATION };
    await db.query("insert into components(scene_object_id, type, props) values ($1, 'Light', $2)",
      [prefab.objectId, JSON.stringify(original)]);
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, other] = scene.root.children;
    const read = async () => (await db.query(
      'select scene_object from node_modifications where scene_id = $1 and node_id = $2',
      [main.id, first.actualNodeId],
    )).rows[0]?.scene_object ?? {};
    assert.equal(scene.beginPropertyEdit(first, editing.lightTarget(other.sceneObject.components.Light, 'color')), undefined);
    const runtime = first.lightRuntime;
    assert.notEqual(runtime, other.lightRuntime);
    assert.equal(mobx.isObservable(runtime), false);
    assert.equal(mobx.isObservable(runtime.color), false);
    runtime.linear = 0.75;
    const controls = lightControls(first);
    const [picker] = controls('color-picker');
    const color = [0.4, 0.3, 0.2, 1];
    picker.onGestureStart();
    picker.onChange([0, 0, 0, 1]);
    assert.deepEqual([...runtime.color], [0, 0, 0, 1]);
    picker.onGestureEnd(true);
    assert.deepEqual([...runtime.color], original.color);
    await scene.pendingSaves;
    assert.deepEqual(await read(), {});
    assert.deepEqual([...first.sceneObject.components.Light.color], original.color);
    picker.onGestureStart();
    picker.onChange([0, 0, 0, 1]);
    picker.onChange(color);
    picker.onGestureEnd();
    await scene.pendingSaves;
    assert.deepEqual(await read(), { Light: { color } });
    assert.deepEqual([...other.sceneObject.components.Light.color], original.color);
    await scene.stepSceneHistory('undo');
    assert.deepEqual([...first.sceneObject.components.Light.color], original.color);
    assert.deepEqual([...runtime.color], original.color);
    assert.equal(runtime.linear, 0.75);

    const playback = new playbackModule.default(scene.root, {});
    const history = () => JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
    const before = history();
    const enqueue = scene.saves.enqueue;
    let writes = 0;
    scene.saves.enqueue = (...args) => { writes++; return enqueue.apply(scene.saves, args); };
    playback.play();
    assert.equal(runtime.linear, original.linear);
    const input = [0.5, 0.6, 0.7, 1];
    runtime.color = input;
    input[0] = 1;
    runtime.color[1] = 0;
    runtime.lightType = 'spot';
    runtime.spotCastShadows = true;
    runtime.spotRange = 42;
    runtime.luminousFlux = 123;
    runtime.sourceRadius = 0.4;
    runtime.illuminance = 50;
    runtime.useTemperature = true;
    runtime.temperatureK = 3200;
    assert.throws(() => { runtime.temperatureK = 999; });
    assert.equal(runtime.temperatureK, 3200);
    assert.equal(other.lightRuntime.luminousFlux, 800);
    playback.pause();
    playback.play();
    const drawable = [...first.renderNode.components].find(component => component.type === 'Light');
    assert.equal(drawable.props, runtime);
    assert.deepEqual([...drawable.props.color], [0.5, 0, 0.7, 1]);
    assert.equal(drawable.props.lightType, 'spot');
    assert.equal(drawable.props.spotCastShadows, true);
    assert.equal(drawable.props.spotRange, 42);
    assert.deepEqual([...other.lightRuntime.color], original.color);
    assert.equal(other.lightRuntime.lightType, 'point');
    assert.deepEqual([...first.sceneObject.components.Light.toDescriptor().color], original.color);
    playback.stop();
    assert.deepEqual([...runtime.color], original.color);
    assert.equal(runtime.lightType, 'point');
    assert.equal(runtime.spotCastShadows, false);
    assert.equal(runtime.spotRange, SPOT_LIGHT_DEFAULTS.spotRange);
    assert.deepEqual([runtime.luminousFlux, runtime.sourceRadius, runtime.illuminance, runtime.useTemperature,
      runtime.temperatureK], [800, 0.05, 100, false, 6500]);
    await scene.pendingSaves;
    scene.saves.enqueue = enqueue;
    assert.equal(writes, 0);
    assert.equal(history(), before);
    assert.deepEqual(await read(), {});
    await scene.stepSceneHistory('redo');
    assert.deepEqual([...runtime.color], color);
    assert.deepEqual(await read(), { Light: { color } });
    controls('input')[0].onChange({ target: { checked: true } });
    const labels = lightControls(first)('property-label');
    assert.equal(labels.find(item => item.propertyPath === 'color').property.override, true);
    assert.equal(labels.find(item => item.propertyPath === 'linear').property.override, false);
    const [distance, , linear] = lightControls(first)('number-input');
    linear.onFocus();
    linear.onChange(0.4);
    linear.onEditCancel();
    linear.onEditEnd();
    await scene.pendingSaves;
    assert.equal(first.sceneObject.components.Light.linear, original.linear);
    assert.equal((await read()).Light.linear, undefined);
    for (const [input, value] of [[distance, 35], [linear, 0.2]]) {
      input.onFocus();
      input.onChange(1);
      input.onChange(value);
      input.onEditEnd();
    }
    await scene.pendingSaves;
    assert.deepEqual(await read(), { Light: { color, pointCastShadows: true, pointShadowDistance: 35, linear: 0.2 } });
    await scene.stepSceneHistory('undo');
    assert.equal(first.sceneObject.components.Light.linear, original.linear);
    await scene.stepSceneHistory('redo');
    const [menu] = lightControls(first, true)('preset-menu');
    menu.menuItems().find((item) => item.name === '100').action();
    await scene.pendingSaves;
    assert.deepEqual((await read()).Light, {
      color, pointCastShadows: true, pointShadowDistance: 35, constant: 1, linear: 0.045, quadratic: 0.0075,
    });
    await scene.stepSceneHistory('undo');
    assert.deepEqual(await read(), { Light: { color, pointCastShadows: true, pointShadowDistance: 35, linear: 0.2 } });
    await db.query("update components set props = $1 where scene_object_id = $2 and type = 'Light'",
      [JSON.stringify({ ...original, quadratic: 0.5 }), prefab.objectId]);
    const reopened = await PropertyScene.fromDescriptor(main);
    const instance = reopened.root.children.find((node) => node.actualNodeId === first.actualNodeId);
    const light = instance.sceneObject.components.Light;
    assert.deepEqual([...light.color], color);
    assert.equal(light.quadratic, 0.5);
    assert.equal(light.linear, 0.2);
    assert.deepEqual([...instance.lightRuntime.color], color);
    assert.equal(instance.lightRuntime.quadratic, 0.5);
    await reopened.revertOverride(instance, instance.getTopLevelModifierNode().modifierNode, 'Light', 'color');
    assert.deepEqual([...light.color], original.color);
    assert.deepEqual([...instance.lightRuntime.color], original.color);
    assert.deepEqual(await read(), { Light: { pointCastShadows: true, pointShadowDistance: 35, linear: 0.2 } });
    const equalLinear = lightControls(instance)('number-input')[2];
    equalLinear.onFocus();
    equalLinear.onChange(original.linear);
    equalLinear.onEditEnd();
    await reopened.pendingSaves;
    assert.equal((await read()).Light.linear, original.linear);
    assert.equal(lightControls(instance)('property-label').find(p => p.propertyPath === 'linear').property.override, true);
    // Light membership lives in the placement data, even for equal values.
    reopened.setComponentProperties(instance, 'Light', [
      { ...editing.lightTarget(light, 'linear'), removeOverride: true },
    ]);
    await reopened.pendingSaves;
    assert.equal(Object.hasOwn((await read()).Light, 'linear'), false);
    assert.equal(light.linear, original.linear);
    await reopened.stepSceneHistory('undo');
    assert.equal((await read()).Light.linear, original.linear);
    await db.query("update components set props = $1 where scene_object_id = $2 and type = 'Light'",
      [JSON.stringify({ ...original, linear: 0.7 }), prefab.objectId]);
    const changedParent = await PropertyScene.fromDescriptor(main);
    for (const placement of changedParent.root.children) {
      assert.equal(placement.sceneObject.components.Light.linear,
        placement.actualNodeId === first.actualNodeId ? original.linear : 0.7);
    }
    const source = changedParent.root.children.find(node => node.actualNodeId === first.actualNodeId);
    const sibling = changedParent.root.children.find(node => node !== source);
    sibling.lightRuntime.constant = 9;
    changedParent.getApplyTargets(source, 'Light', 'linear')[0].action();
    await changedParent.pendingSaves;
    await delay(0);
    assert.equal(sibling.lightRuntime.linear, original.linear);
    assert.equal(sibling.lightRuntime.constant, 9);
    await changedParent.stepSceneHistory('undo');
    assert.equal(sibling.lightRuntime.linear, 0.7);
    assert.equal(sibling.lightRuntime.constant, 9);
  } finally {
    await db.end();
  }
});

test('spot light prefab overrides merge and replay without changing the source light', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Spot light instance scene');
    const prefab = await createScene(db, 'Light prefab');
    const original = { color: [1, 0.5, 0.25, 1], ...LIGHT_DEFAULT_ATTENUATION };
    await db.query("insert into components(scene_object_id, type, props) values ($1, 'Light', $2)",
      [prefab.objectId, JSON.stringify(original)]);
    const scene = await Scene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const instance = scene.root.children.find((node) => node.sceneId === prefab.id);
    assert.ok(instance);
    const physical = { lightingMode: 'Physical', luminousFlux: 1800, useTemperature: true, temperatureK: 3000,
      sourceRadius: 0.16, illuminance: 55 };
    const edits = [{ lightType: 'spot' }, { spotRange: 17 },
      { spotInnerAngle: 35, spotOuterAngle: 65, spotCastShadows: true, ...physical }];
    const light = instance.sceneObject.components.Light;
    const history = scene.sceneUndo.length;
    for (const patch of edits) {
      scene.setComponentProperties(instance, 'Light', Object.entries(patch).map(([key, value]) => ({
        ...editing.lightTarget(light, key), value,
      })));
    }
    await scene.pendingSaves;
    assert.equal(scene.sceneUndo.length, history + edits.length);
    const readOverride = async () => (await db.query(
      'select scene_object from node_modifications where scene_id = $1 and node_id = $2',
      [main.id, instance.actualNodeId],
    )).rows[0]?.scene_object.Light;
    const merged = { ...physical, lightType: 'spot', spotRange: 17, spotInnerAngle: 35, spotOuterAngle: 65, spotCastShadows: true };
    assert.deepEqual(await readOverride(), merged);
    assert.deepEqual((await db.query(
      "select props from components where scene_object_id = $1 and type = 'Light'", [prefab.objectId],
    )).rows[0].props, original);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(await readOverride(), { lightType: 'spot', spotRange: 17 });
    assert.equal(instance.sceneObject.components.Light.spotOuterAngle, SPOT_LIGHT_DEFAULTS.spotOuterAngle);
    assert.equal(instance.sceneObject.components.Light.spotCastShadows, false);
    assert.equal(light.runtime.lightingMode, 'Legacy');
    assert.equal(light.runtime.luminousFlux, 800);
    await scene.stepSceneHistory('redo');
    assert.deepEqual(await readOverride(), merged);
    const reopened = await Scene.fromDescriptor(main);
    const saved = reopened.root.children.find((node) => node.sceneId === prefab.id).sceneObject.components.Light;
    for (const [key, value] of Object.entries(merged)) assert.equal(saved[key], value);
    assert.equal(saved.runtime.lightingMode, 'Physical');
    await scene.revertOverride(instance, instance.getTopLevelModifierNode().modifierNode, 'Light', 'temperatureK');
    assert.equal(light.runtime.temperatureK, 6500);
    scene.getApplyTargets(instance, 'Light', 'luminousFlux')[0].action();
    await scene.pendingSaves;
    await delay(0);
    assert.equal((await db.query("select props from components where scene_object_id = $1 and type = 'Light'",
      [prefab.objectId])).rows[0].props.luminousFlux, 1800);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('particle renderer mode, mesh, and alignment replay independently of material', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Renderer history scene');
    const { rows: [{ id: materialId }] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Renderer material', 1, '{}') returning id",
    );
    const { rows: [{ id: meshId }] } = await db.query(
      "insert into models(name, filename) values ('Renderer mesh', 'history-mesh.fbx') returning id",
    );
    const scene = await Scene.fromDescriptor(main);
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => ({ renderer: { enabled: true, materialId } }) },
    }, 'Emitter', scene.root);
    const renderer = node.sceneObject.components.ParticleSystem.renderer;
    function change(key, defaultValue, value) {
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: ['renderer', key], grouping: 'discrete',
        field: renderer[key], defaultValue,
      }, value);
    }
    async function verify(mode, mesh, alignment) {
      assert.equal(renderer.mode.get(), mode);
      assert.equal(renderer.meshId.get(), mesh);
      assert.equal(renderer.renderAlignment.get(), alignment);
      assert.equal(renderer.materialId.get(), materialId);
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.equal(props.renderer.mode ?? 'Billboard', mode);
      assert.equal(props.renderer.meshId, mesh);
      assert.equal(props.renderer.renderAlignment ?? 'View', alignment);
      assert.equal(props.renderer.materialId, materialId);
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }

    change('mode', 'Billboard', 'Mesh');
    change('meshId', undefined, meshId);
    change('renderAlignment', 'View', 'Local');
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    await verify('Mesh', meshId, 'Local');
    await step('undo');
    await verify('Mesh', meshId, 'View');
    await step('undo');
    await verify('Mesh', undefined, 'View');
    await step('undo');
    await verify('Billboard', undefined, 'View');
    await step('redo');
    await step('redo');
    await step('redo');
    await verify('Mesh', meshId, 'Local');

    change('mode', 'Billboard', 'Horizontal Billboard');
    await scene.pendingSaves;
    await verify('Horizontal Billboard', meshId, 'Local');
    await step('undo');
    await verify('Mesh', meshId, 'Local');
    await step('redo');
    await verify('Horizontal Billboard', meshId, 'Local');
  } finally {
    await db.end();
  }
});

// Legacy payloads deliberately bypass the current editor codecs.
async function seedParticleOverride(db, node, particles, name) {
  const modifier = node.getTopLevelModifierNode().modifierNode;
  await db.query(
    'insert into node_modifications(scene_id,node_id,path_id,scene_object) values ($1,$2,$3,$4)',
    [modifier.sceneId, modifier.id, node.getPathId(modifier), JSON.stringify({ name, ParticleSystem: particles })],
  );
}

// Replay the actual SQL over legacy fixtures in the migrated temporary cluster
// without changing Lucid's schema history. A second pass must write no rows.
async function replayMigration(db, name) {
  const statements = [];
  const Migration = load(join(serverRepo, 'database/migrations', name + '.ts'), {
    '@adonisjs/lucid/schema': { BaseSchema: class { schema = { raw: sql => statements.push(sql) }; } },
  }).default;
  await new Migration().up();
  for (const sql of statements) await db.query(sql);
  for (const sql of statements) assert.equal((await db.query(sql)).rowCount, 0);
}

test('particle descriptor migration preserves speed distributions and sparse renderer overrides', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Descriptor migration');
    const prefab = await createScene(db, 'Legacy billboard');
    const baseSpeed = { type: 'Random', value: [2, 8] };
    const customSpeed = { type: 'Random', value: [0, 3] };
    const legacy = { startVelocity: baseSpeed, renderer: { mode: 'Streteched Billboard', renderAlignment: 'World,' } };
    const conflict = { startVelocity: baseSpeed, startSpeed: customSpeed, renderer: { mode: 'FlatBillboard' } };
    await db.query(
      `insert into components(scene_object_id,type,props) values
        ($1,'ParticleSystem',$3), ($2,'ParticleSystem',$4), ($2,'Light',$3)`,
      [prefab.objectId, main.objectId, JSON.stringify(legacy), JSON.stringify(conflict)],
    );
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, second] = scene.root.children;
    await seedParticleOverride(db, first, {
      startVelocity: customSpeed, renderer: { mode: 'FlatBillboard', renderAlignment: 'World,' },
    }, 'Custom');
    await seedParticleOverride(db, second, { renderer: { mode: 'Streteched Billboard' } });
    const read = async node => (await db.query(
      'select scene_object from node_modifications where scene_id=$1 and node_id=$2',
      [main.id, node.actualNodeId],
    )).rows[0].scene_object;

    await replayMigration(db, '1732487084677_normalize_particle_descriptors');
    const component = async (id, type = 'ParticleSystem') => (await db.query(
      'select props from components where scene_object_id=$1 and type=$2', [id, type],
    )).rows[0].props;
    assert.deepEqual(await component(prefab.objectId), {
      startSpeed: baseSpeed, renderer: { mode: 'Stretched Billboard', renderAlignment: 'World' },
    });
    assert.deepEqual(await component(main.objectId), { startSpeed: customSpeed, renderer: { mode: 'Horizontal Billboard' } });
    assert.deepEqual(await component(main.objectId, 'Light'), legacy);
    const renderer = { mode: 'Horizontal Billboard', renderAlignment: 'World' };
    const expected = { name: 'Custom', ParticleSystem: { startSpeed: customSpeed, renderer } };
    assert.deepEqual(await read(first), expected);
    assert.deepEqual(await read(second), { ParticleSystem: { renderer: { mode: 'Stretched Billboard' } } });

    const reopened = await PropertyScene.fromDescriptor(main);
    const instance = reopened.root.children.find(node => node.actualNodeId === first.actualNodeId);
    const props = instance.sceneObject.components.ParticleSystem;
    assert.equal(props.renderer.mode.get(), particleTypes.RenderMode.HorizontalBillboard);
    assert.equal(props.renderer.renderAlignment.get(), particleTypes.RenderAlignment.World);
    assert.deepEqual([...props.startSpeed.value], customSpeed.value);
    await reopened.revertOverride(instance, instance.modifierNode, 'ParticleSystem', 'startSpeed');
    assert.deepEqual([...props.startSpeed.value], baseSpeed.value);
    assert.deepEqual(await read(first), { name: 'Custom', ParticleSystem: { renderer } });
    await reopened.stepSceneHistory('undo');
    assert.deepEqual(await read(first), expected);
    await reopened.stepSceneHistory('redo');
    assert.deepEqual(await read(first), { name: 'Custom', ParticleSystem: { renderer } });
  } finally {
    await db.end();
  }
});

test('particle value migration preserves curves, existing axes and sparse inheritance', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Particle values');
    const prefab = await createScene(db, 'Particle source');
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem','{}')", [prefab.objectId]);
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, second] = scene.root.children;
    await seedParticleOverride(db, second, { lifetimeSize: { enabled: false } });
    const axis = { value: [2, 7], curve: [particleCurve(0, 1), particleCurve(1, 0)], curveRange: [2, 10] };
    const scalar = { type: 'RandomCurve', ...axis };
    const expanded = { separateAxes: false, type: 'RandomCurve', values: [axis, axis, axis] };
    const axes = { type: 'Constant', values: [{ value: [1, 1] }, { value: [2, 2] }, { value: [3, 3] }] };
    const rotation = { ...axes, separateAxes: true };
    const pair = { value: [4, 4] };
    const repeated = { separateAxes: false, type: 'Constant', values: [pair, pair, pair] };
    const bursts = [{ time: 1, count: pair, cycles: 1, interval: 1, probability: 1 }];
    const base = {
      startSize: scalar, startRotation: axes, lifetimeSize: { enabled: true, size: pair },
      lifetimeRotation: { angularVelocity: rotation }, emissions: { rate: 12, bursts }, startSpeed: scalar,
    };
    const local = {
      startRotation: pair, lifetimeSize: { size: scalar }, lifetimeRotation: { angularVelocity: scalar },
      emissions: { rate: -2 },
    };
    // Seed old JSON directly, before any editor attempts to read it.
    await db.query("update components set props=$2 where scene_object_id=$1 and type='ParticleSystem'",
      [prefab.objectId, JSON.stringify(base)]);
    const negative = { emissions: { enabled: false, rate: -0.1, bursts }, startSize: rotation };
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2),($1,'Light',$2)",
      [main.objectId, JSON.stringify(negative)]);
    await seedParticleOverride(db, first, local, 'Custom');
    const component = async (id, type = 'ParticleSystem') => (await db.query(
      'select props from components where scene_object_id=$1 and type=$2', [id, type],
    )).rows[0].props;
    const read = async node => (await db.query(
      'select scene_object from node_modifications where scene_id=$1 and node_id=$2', [main.id, node.actualNodeId],
    )).rows[0].scene_object;

    await replayMigration(db, '1732487084678_normalize_particle_values');
    assert.deepEqual(await component(prefab.objectId), {
      ...base, startSize: expanded, startRotation: { ...axes, separateAxes: false },
      lifetimeSize: { enabled: true, size: repeated },
    });
    assert.deepEqual(await component(main.objectId), { ...negative, emissions: { enabled: false, rate: 0, bursts } });
    assert.deepEqual(await component(main.objectId, 'Light'), negative);
    const overrides = {
      startRotation: repeated, lifetimeSize: { size: expanded }, lifetimeRotation: { angularVelocity: expanded },
    };
    assert.deepEqual(await read(first), { name: 'Custom', ParticleSystem: { ...overrides, emissions: { rate: 0 } } });
    assert.deepEqual(await read(second), { ParticleSystem: { lifetimeSize: { enabled: false } } });

    const reopened = await PropertyScene.fromDescriptor(main);
    const instance = reopened.root.children.find(node => node.actualNodeId === first.actualNodeId);
    const props = instance.sceneObject.components.ParticleSystem;
    assert.deepEqual([...sampleVector(props.startSize, 0, () => 0.25)], [4, 4, 4]);
    assert.deepEqual([...sampleVector(props.lifetimeSize.size, 0, () => 0.75)], [8, 8, 8]);
    assert.equal(instance.particleRuntime.emissionRate, 0);
    await reopened.revertOverride(instance, instance.modifierNode, 'ParticleSystem', 'emissions.rate');
    assert.equal(instance.particleRuntime.emissionRate, 12);
    assert.deepEqual(await read(first), { name: 'Custom', ParticleSystem: overrides });
    await reopened.revertOverride(instance, instance.modifierNode, 'ParticleSystem', 'lifetimeSize.size');
    assert.deepEqual([...sampleVector(props.lifetimeSize.size, 0)], [4, 4, 4]);
    await reopened.stepSceneHistory('undo');
    assert.deepEqual(await read(first), { name: 'Custom', ParticleSystem: overrides });
    await reopened.stepSceneHistory('redo');
    assert.deepEqual([...sampleVector(props.lifetimeSize.size, 0)], [4, 4, 4]);
  } finally {
    await db.end();
  }
});

test('particle rate migration preserves settings, prefab inheritance and history when editing back to default', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Rate migration');
    const prefab = await createScene(db, 'Legacy emitter');
    const settings = { enabled: false, bursts: [{ time: 1, count: { value: [5, 5] }, cycles: 1, probability: 1 }] };
    const add = async (id, props, type = 'ParticleSystem') => {
      const { rows } = await db.query(
        'insert into components(scene_object_id,type,props) values ($1,$2,$3) returning id',
        [id, type, JSON.stringify(props)],
      );
      return async () => (await db.query('select props from components where id=$1', [rows[0].id])).rows[0].props;
    };
    const base = await add(prefab.objectId, { rate: 20, duration: 4, emissions: settings });
    const conflict = await add(main.objectId, { rate: 9, emissions: { rate: 0, enabled: false } });
    const unrelated = await add((await createScene(db, 'Unrelated')).objectId, { rate: 7 }, 'Light');
    const zero = await add((await createScene(db, 'Zero')).objectId, { rate: 0 });
    const untouched = await add((await createScene(db, 'Current')).objectId, { emissions: { rate: 15 } });
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, second] = scene.root.children;
    await seedParticleOverride(db, first, { rate: 0, emissions: { enabled: true } }, 'Custom');
    await seedParticleOverride(db, second, { rate: 1, emissions: { rate: 35 } });
    const read = async node => (await db.query(
      'select scene_object from node_modifications where scene_id=$1 and node_id=$2',
      [main.id, node.actualNodeId],
    )).rows[0].scene_object;

    await replayMigration(db, '1732487084676_normalize_particle_emission_rates');
    const expected = rate => ({ duration: 4, emissions: { ...settings, rate } });
    assert.deepEqual(await base(), expected(20));
    assert.deepEqual(await conflict(), { emissions: { rate: 0, enabled: false } });
    assert.deepEqual(await zero(), { emissions: { rate: 0 } });
    assert.deepEqual(await untouched(), { emissions: { rate: 15 } });
    assert.deepEqual(await unrelated(), { rate: 7 });
    assert.deepEqual(await read(first), { name: 'Custom', ParticleSystem: { emissions: { enabled: true, rate: 0 } } });
    assert.deepEqual(await read(second), { ParticleSystem: { emissions: { rate: 35 } } });

    const reopened = await PropertyScene.fromDescriptor(main);
    const instance = reopened.root.children.find(node => node.actualNodeId === first.actualNodeId);
    assert.equal(instance.particleRuntime.emissionRate, 0);
    await reopened.revertOverride(instance, instance.modifierNode, 'ParticleSystem', 'emissions.rate');
    assert.equal(instance.particleRuntime.emissionRate, 20);
    assert.deepEqual(await read(first), { name: 'Custom', ParticleSystem: { emissions: { enabled: true } } });

    const editor = await PropertyScene.fromDescriptor(prefab);
    const field = editor.root.sceneObject.components.ParticleSystem.emissions.rate;
    editor.setComponentProperty(editor.root, {
      componentType: 'ParticleSystem', path: ['emissions', 'rate'], grouping: 'typing', field, defaultValue: 2,
    }, 2);
    await editor.pendingSaves;
    assert.deepEqual(await base(), expected(2));
    await editor.stepSceneHistory('undo');
    assert.deepEqual(await base(), expected(20));
    await editor.stepSceneHistory('redo');
    assert.deepEqual(await base(), expected(2));
    const final = await PropertyScene.fromDescriptor(main);
    const live = node => final.root.children.find(child => child.actualNodeId === node.actualNodeId).particleRuntime;
    assert.deepEqual([live(first).emissionRate, live(second).emissionRate], [2, 35]);
  } finally {
    await db.end();
  }
});

test('emissions history replays toggles, grouped rate edits, and ordered burst changes', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Emissions history scene');
    const scene = await Scene.fromDescriptor(main);
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => ({ emissions: { enabled: true, rate: 2, bursts: [] }, loop: false }) },
    }, 'Emitter', scene.root);
    const emissions = node.sceneObject.components.ParticleSystem.emissions;

    function edit(property, field, defaultValue, value, grouping) {
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: ['emissions', property], field, defaultValue, grouping,
      }, value);
    }
    const rows = () => emissions.bursts.get();
    const bursts = {
      get: () => PSBursts.describe(rows()),
      replace: value => emissions.replaceBursts(value),
    };
    function saveBursts(next, grouping = 'discrete') {
      edit('bursts', bursts, [], PSBursts.describe(next), grouping);
    }

    async function saved() {
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.equal(props.loop, false);
      return props.emissions;
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }

    edit('enabled', emissions.enabled, true, false, 'discrete');
    edit('rate', emissions.rate, 2, 1, 'typing');
    edit('rate', emissions.rate, 2, 12, 'typing');
    saveBursts([emissions.createBurst()]);
    saveBursts([...rows(), emissions.createBurst({ time: 4, count: { value: [6, 6] }, cycles: 2, interval: 1, probability: 1 })]);
    saveBursts(rows().map((row, index) => index === 0 ? { ...row, time: 1 } : row), 'typing');
    saveBursts(rows().map((row, index) => index === 0 ? { ...row, time: 12 } : row), 'typing');
    scene.finishPropertyEdits();
    const countEdit = scene.beginPropertyEdit(node, {
      componentType: 'ParticleSystem', path: ['emissions', 'bursts'], field: bursts, defaultValue: [],
    });
    const first = rows()[0];
    for (const value of [3, 32]) {
      const draft = bursts.get();
      draft[0].count.value = [value, 1];
      assert.ok(countEdit.preview(draft));
      assert.equal(rows()[0], first);
    }
    countEdit.commit();
    saveBursts(rows().slice(0, 1));
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.deepEqual((await saved()).bursts.map(({ time }) => time), [12]);

    await step('undo');
    assert.deepEqual((await saved()).bursts.map(({ time }) => time), [12, 4]);
    assert.equal(rows()[0].count.value[0], 32);
    assert.equal(rows()[1].count.value[0], 6);
    await step('undo');
    assert.equal(rows()[0].count.value[0], 1);
    await step('undo');
    assert.deepEqual((await saved()).bursts.map(({ time }) => time), [0, 4]);
    await step('undo');
    await step('undo');
    assert.equal(rows().length, 0);
    await step('undo');
    assert.equal(emissions.rate.get(), 2);
    assert.equal(node.particleRuntime.emissionRate, 2);
    assert.equal(emissions.enabled.get(), false);
    assert.equal(emissions.runtime.emissionsEnabled, false);
    await step('undo');
    assert.equal(emissions.enabled.get(), true);
    assert.equal(emissions.runtime.emissionsEnabled, true);

    for (let i = 0; i < 7; i++) {
      await step('redo');
    }
    assert.deepEqual((await saved()).bursts.map(({ time }) => time), [12]);
    assert.equal(rows()[0].count.value[0], 32);
    assert.equal(emissions.rate.get(), 12);
    assert.equal(node.particleRuntime.emissionRate, 12);
    assert.equal(emissions.enabled.get(), false);
    assert.equal(emissions.runtime.emissionsEnabled, false);

    const before = (await saved()).bursts;
    const newer = before.map((burst) => ({ ...burst, probability: 0.5 }));
    await expectSuccess(request('PATCH', `/api/scene-objects/${node.sceneObject.id}/components/ParticleSystem/property`, {
      path: ['emissions', 'bursts'], previous: { value: before }, value: { value: newer },
    }));
    await scene.stepSceneHistory('undo');
    assert.match(scene.saveErrors.get('scene-history'), /saved component property changed/i);
    assert.deepEqual((await saved()).bursts, newer);
    assert.equal(scene.canRedoScene, false);
  } finally {
    await db.end();
  }
});

test('particle value descriptors replay type changes, separate bounds, and committed curve drags', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Value history scene');
    const scene = await Scene.fromDescriptor(main);
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => ({ loop: false }) },
    }, 'Emitter', scene.root);
    const { lifetime, startSpeed } = node.sceneObject.components.ParticleSystem;
    const { Constant, Random, Curve } = particleTypes.PSValueType;

    function edit(property, changes, grouping = 'discrete', previewApplied = false) {
      const field = property === 'lifetime' ? lifetime : startSpeed;
      const read = () => field.toDescriptor(false);
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: [property], grouping, previewApplied,
        defaultValue: particleTypes.PARTICLE_VALUE_DEFAULTS[property],
        field: { get: read, replace: (descriptor, override) => field.update(descriptor, override) },
      }, { ...read(), ...changes });
    }
    async function saved() {
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.equal(props.loop, false);
      return props;
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }

    edit('lifetime', { type: Random });
    edit('lifetime', { value: [1, 5] }, 'typing');
    edit('lifetime', { value: [12, 5] }, 'typing');
    scene.finishPropertyEdits();
    edit('lifetime', { value: [12, 2] }, 'typing');
    edit('lifetime', { value: [12, 24] }, 'typing');
    await scene.pendingSaves;
    assert.deepEqual((await saved()).lifetime.value, [12, 24]);
    await step('undo');
    assert.deepEqual(Array.from(lifetime.value), [12, 5]);
    await step('undo');
    assert.deepEqual(Array.from(lifetime.value), [5, 5]);
    assert.equal(lifetime.valueType, Random);
    await step('undo');
    assert.equal(lifetime.valueType, Constant);
    assert.equal((await saved()).lifetime, undefined);
    await step('redo');
    await step('redo');
    await step('redo');

    edit('startSpeed', { type: Curve });
    await scene.pendingSaves;
    const point = startSpeed.curve[0].points[0];
    startSpeed.curve[0].updatePoint(0, { ...point, y: 0.5 }, false);
    await delay(300);
    assert.equal((await saved()).startSpeed.curve[0].points[0].y, 1);
    startSpeed.curve[0].updatePoint(0, { ...point, y: 0.25 }, false);
    edit('startSpeed', {}, 'discrete', true);
    await scene.pendingSaves;
    assert.equal((await saved()).startSpeed.curve[0].points[0].y, 0.25);
    await step('undo');
    assert.equal(startSpeed.curve[0].points[0].y, 1);
    assert.equal(startSpeed.valueType, Curve);
    assert.deepEqual(Array.from(lifetime.value), [12, 24]);
    await step('redo');
    assert.equal(startSpeed.curve[0].points[0].y, 0.25);
    assert.equal((await saved()).startSpeed.curve[0].points[0].y, 0.25);

    edit('startSpeed', { type: 'RandomCurve', curveRange: [2, 10] });
    await scene.pendingSaves;
    const second = startSpeed.curve[1];
    second.updatePoint(0, { ...second.points[0], y: 0.75 }, false);
    edit('startSpeed', {}, 'discrete', true);
    await scene.pendingSaves;
    await step('undo');
    assert.equal(samplers.prepareScalar(startSpeed.toDescriptor(false))(0, () => 1), 10);
    await step('redo');
    const reopened = new psValue.default((await saved()).startSpeed);
    assert.equal(samplers.prepareScalar(reopened.toDescriptor(false))(0, () => 0), 4);
    assert.equal(samplers.prepareScalar(reopened.toDescriptor(false))(0, () => 1), 8);
  } finally {
    await db.end();
  }
});

test('particle size and rotation history restores axis mode, individual axes, and committed curves', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Particle axis history scene');
    const scene = await Scene.fromDescriptor(main);
    const initial = {
      lifetime: { value: [3, 4] }, startSpeed: { type: 'Random', value: [2, 8] },
      startSize: { separateAxes: false, type: 'Constant', values: [{ value: [2, 2] }, { value: [4, 4] }, { value: [6, 6] }] },
    };
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => initial },
    }, 'Emitter', scene.root);
    const { startSize, startRotation } = node.sceneObject.components.ParticleSystem;
    function edit(property, changes, grouping = 'discrete', previewApplied = false) {
      const field = property === 'startSize' ? startSize : startRotation;
      const read = () => field.toDescriptor(false);
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: [property], grouping, previewApplied,
        defaultValue: particleTypes.PARTICLE_VALUE_3D_DEFAULT,
        field: { get: read, replace: (descriptor, override) => field.update(descriptor, override) },
      }, { ...read(), ...changes });
    }
    function editAxis(index, bound) {
      const { values } = startSize.toDescriptor(false);
      values[index] = { ...values[index], value: [bound, values[index].value[1]] };
      edit('startSize', { values }, 'typing');
    }
    async function saved() {
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.deepEqual(props.lifetime, initial.lifetime);
      assert.deepEqual(props.startSpeed, initial.startSpeed);
      return props;
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }

    edit('startSize', { separateAxes: true });
    editAxis(0, 1);
    editAxis(0, 12);
    scene.finishPropertyEdits();
    editAxis(2, 2);
    editAxis(2, 24);
    await scene.pendingSaves;
    assert.deepEqual(Array.from(sampleVector(startSize, 0)), [12, 4, 24]);
    await step('undo');
    assert.deepEqual(Array.from(sampleVector(startSize, 0)), [12, 4, 6]);
    await step('undo');
    assert.deepEqual(Array.from(sampleVector(startSize, 0)), [2, 4, 6]);
    await step('undo');
    assert.equal(startSize.separateAxes, false);
    assert.deepEqual(Array.from(sampleVector(startSize, 0)), [2, 2, 2]);
    assert.deepEqual((await saved()).startSize, initial.startSize);
    await step('redo');
    await step('redo');
    await step('redo');
    assert.deepEqual(Array.from(sampleVector(startSize, 0)), [12, 4, 24]);

    edit('startRotation', { separateAxes: true });
    edit('startRotation', { type: particleTypes.PSValueType.Curve });
    await scene.pendingSaves;
    const curve = startRotation.values[2].curve[0];
    const point = curve.points[0];
    curve.updatePoint(0, { ...point, y: 0.45 }, false);
    await delay(300);
    assert.equal((await saved()).startRotation.values[2].curve[0].points[0].y, 1);
    curve.updatePoint(0, { ...point, y: 0.3 }, false);
    edit('startRotation', {}, 'discrete', true);
    await scene.pendingSaves;
    assert.equal((await saved()).startRotation.values[2].curve[0].points[0].y, 0.3);
    await step('undo');
    assert.equal(startRotation.values[2].curve[0].points[0].y, 1);
    assert.equal(startRotation.style, particleTypes.PSValueType.Curve);
    assert.deepEqual(Array.from(sampleVector(startSize, 0)), [12, 4, 24]);
    await step('redo');
    assert.equal(startRotation.values[2].curve[0].points[0].y, 0.3);

    edit('startRotation', { type: 'RandomCurve' });
    await scene.pendingSaves;
    const second = startRotation.values[2].curve[1];
    second.updatePoint(0, { ...second.points[0], y: 0.7 }, false);
    edit('startRotation', {}, 'discrete', true);
    await scene.pendingSaves;
    await step('undo');
    assert.equal(startRotation.values[2].curve[1].points[0].y, 1);
    await step('redo');
    const reopened = new PSValue3D((await saved()).startRotation);
    assert.deepEqual([...sampleVector(reopened, 0, () => 0.5)], [1, 1, 0.5]);
  } finally {
    await db.end();
  }
});

test('particle start color restores gradient key edits and preserves other properties', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Gradient history scene');
    const { rows: [{ id: materialId }] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Gradient material', 1, '{}') returning id",
    );
    const scene = await Scene.fromDescriptor(main);
    const initialAxes = JSON.parse(JSON.stringify(particleTypes.PARTICLE_VALUE_3D_DEFAULT));
    const initial = { startSize: initialAxes, startRotation: initialAxes, renderer: { materialId } };
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => initial },
    }, 'Emitter', scene.root);
    const { startColor } = node.sceneObject.components.ParticleSystem;
    const descriptor = () => startColor.toDescriptor(false);
    function edit(mutation, grouping) {
      mobx.runInAction(mutation);
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: ['startColor'], grouping, previewApplied: true,
        defaultValue: {},
        field: {
          get: descriptor,
          replace: (value) => startColor.update(value),
        },
      }, descriptor());
    }
    async function saved() {
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.deepEqual(props.startSize, initial.startSize);
      assert.deepEqual(props.startRotation, initial.startRotation);
      assert.equal(props.renderer.materialId, materialId);
      return props.startColor;
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }
    const gradient = () => startColor.gradients[0];
    let id;
    edit(() => { startColor.style = { value: particleTypes.PSColorType.Gradient }; }, 'discrete');
    edit(() => { id = gradient().addColorKey(0.25, true).id; }, 'discrete');
    await scene.pendingSaves;
    edit(() => gradient().moveColorKey(id, 0.4, true), 'gesture');
    assert.equal(scene.undoSceneLabel, 'Undo Change Start Color');
    await delay(300);
    assert.equal((await saved()).gradients[0].colorKeys.find((key) => key.id === id).position, 0.25);
    edit(() => gradient().moveColorKey(id, 0.6, true), 'gesture');
    scene.finishPropertyEdits();
    edit(() => gradient().colorChange(id, [0.6, 0.1, 0.2], true), 'gesture');
    scene.finishPropertyEdits();
    edit(() => gradient().deleteColorKey(id, true), 'discrete');
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.equal(gradient().colorKeys.some((key) => key.id === id), false);
    assert.equal(scene.undoSceneLabel, 'Undo Change Start Color');

    function assertKey(position, color) {
      const key = gradient().colorKeys.find((entry) => entry.id === id);
      assert.equal(key.position, position);
      assert.deepEqual(Array.from(key.value), color);
    }
    await step('undo');
    assert.equal(scene.redoSceneLabel, 'Redo Change Start Color');
    assertKey(0.6, [0.6, 0.1, 0.2]);
    await step('undo');
    assertKey(0.6, [1, 1, 1]);
    await step('undo');
    assertKey(0.25, [1, 1, 1]);
    await step('undo');
    assert.equal(gradient().colorKeys.some((key) => key.id === id), false);
    await step('redo');
    await step('redo');
    await step('redo');
    assertKey(0.6, [0.6, 0.1, 0.2]);
    await step('redo');
    assert.equal((await saved()).gradients[0].colorKeys.some((key) => key.id === id), false);

    let alphaId;
    edit(() => { alphaId = gradient().addAlphaKey(0.5, true).id; }, 'discrete');
    edit(() => gradient().alphaChange(alphaId, 51, true), 'typing');
    await scene.pendingSaves;
    assert.equal((await saved()).gradients[0].alphaKeys.find((key) => key.id === alphaId).value, 0.2);
    await step('undo');
    assert.equal(gradient().alphaKeys.find((key) => key.id === alphaId).value, 1);
  } finally {
    await db.end();
  }
});

test('particle Shape history restores parameters without losing other shape settings', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Shape history scene');
    const scene = await Scene.fromDescriptor(main);
    const initial = { shape: { cone: { originRadius: 2 } }, duration: 7, renderer: { enabled: false } };
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => initial },
    }, 'Emitter', scene.root);
    const { shape } = node.sceneObject.components.ParticleSystem;
    const { ShapeType, SHAPE_DEFAULTS } = particleTypes;
    function edit(path, field, defaultValue, value, grouping = 'discrete') {
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: ['shape', ...path], grouping, field, defaultValue,
      }, value);
    }
    async function saved() {
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.equal(props.duration, initial.duration);
      assert.deepEqual(props.renderer, initial.renderer);
      return props.shape;
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }

    edit(['enabled'], shape.enabled, SHAPE_DEFAULTS.enabled, false);
    edit(['cone', 'angle'], shape.cone.angle, SHAPE_DEFAULTS.cone.angle, 4, 'typing');
    edit(['cone', 'angle'], shape.cone.angle, SHAPE_DEFAULTS.cone.angle, 42, 'typing');
    edit(['type'], shape.type, SHAPE_DEFAULTS.type, ShapeType.Sphere);
    edit(['sphere', 'radius'], shape.sphere.radius, SHAPE_DEFAULTS.sphereRadius, 3, 'typing');
    edit(['sphere', 'radius'], shape.sphere.radius, SHAPE_DEFAULTS.sphereRadius, 35, 'typing');
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.equal((await saved()).sphere.radius, 35);
    assert.equal((await saved()).cone.angle, 42);

    await step('undo');
    assert.equal(shape.sphere.radius.get(), 1);
    assert.equal(shape.type.get(), ShapeType.Sphere);
    await step('undo');
    assert.equal(shape.type.get(), ShapeType.Cone);
    assert.equal(shape.cone.angle.get(), 42);
    await step('undo');
    assert.equal(shape.cone.angle.get(), 25);
    assert.equal(shape.cone.originRadius.get(), 2);
    assert.equal(shape.enabled.get(), false);
    await step('undo');
    assert.equal(shape.enabled.get(), true);

    for (let i = 0; i < 4; i++) await step('redo');
    assert.equal(shape.type.get(), ShapeType.Sphere);
    assert.equal(shape.sphere.radius.get(), 35);
    assert.equal(shape.cone.angle.get(), 42);
    edit(['type'], shape.type, SHAPE_DEFAULTS.type, ShapeType.Hemisphere);
    edit(['hemisphere', 'radius'], shape.hemisphere.radius, SHAPE_DEFAULTS.sphereRadius, 9, 'typing');
    await scene.pendingSaves;
    assert.equal(shape.sphere.radius.get(), 35);
    assert.equal((await saved()).hemisphere.radius, 9);
    await step('undo');
    assert.equal(shape.hemisphere.radius.get(), 1);
    assert.equal(shape.sphere.radius.get(), 35);
  } finally {
    await db.end();
  }
});

test('particle Collision history preserves settings when toggling the module', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Collision history scene');
    const scene = await Scene.fromDescriptor(main);
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => ({ collision: { enabled: true }, duration: 5 }) },
    }, 'Emitter', scene.root);
    const { collision } = node.sceneObject.components.ParticleSystem;
    function edit(key, value, grouping = 'typing') {
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: ['collision', key], grouping,
        field: collision[key], defaultValue: COLLISION_DEFAULTS[key],
      }, value);
    }
    async function verify(expected) {
      assert.equal(collision.enabled.get(), expected.enabled);
      assert.equal(collision.bounce.get(), expected.bounce ?? COLLISION_DEFAULTS.bounce);
      assert.equal(collision.dampen.get(), expected.dampen ?? COLLISION_DEFAULTS.dampen);
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.equal(props.duration, 5);
      assert.deepEqual(props.collision, expected);
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }
    edit('bounce', 0.2);
    edit('bounce', 0.25);
    edit('dampen', 0.7);
    edit('dampen', 0.75);
    edit('enabled', false, 'discrete');
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    await verify({ enabled: false, bounce: 0.25, dampen: 0.75 });
    await step('undo');
    await verify({ enabled: true, bounce: 0.25, dampen: 0.75 });
    await step('undo');
    await verify({ enabled: true, bounce: 0.25 });
    await step('undo');
    await verify({ enabled: true });
    await step('redo');
    await verify({ enabled: true, bounce: 0.25 });
    await step('redo');
    await verify({ enabled: true, bounce: 0.25, dampen: 0.75 });
    await step('redo');
    await verify({ enabled: false, bounce: 0.25, dampen: 0.75 });
  } finally {
    await db.end();
  }
});

test('over-lifetime history preserves curves, colors, axes, and values when toggling modules', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Over-lifetime history scene');
    const scene = await Scene.fromDescriptor(main);
    const baseSize = {
      type: particleTypes.PSValueType.Curve, separateAxes: false,
      values: [{ value: [2, 2] }, { value: [2, 2] }, { value: [2, 2] }],
    };
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => ({ lifetimeSize: { size: baseSize }, duration: 5 }) },
    }, 'Emitter', scene.root);
    const { lifetimeSize, lifetimeRotation, lifetimeColor, lifetimeVelocity } = node.sceneObject.components.ParticleSystem;

    function enable(moduleName, module, next) {
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path: [moduleName, 'enabled'],
        field: module.enabled, defaultValue: false, grouping: 'discrete',
      }, next);
    }
    function edit(path, field, defaultValue, changes, grouping = 'discrete', previewApplied = false) {
      const read = () => field.toDescriptor(false);
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path, grouping, previewApplied, defaultValue,
        field: {
          get: read,
          replace: (descriptor, override) => field.update(descriptor, override),
        },
      }, { ...read(), ...changes });
    }
    async function saved() {
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.equal(props.duration, 5);
      return props;
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }

    enable('lifetimeSize', lifetimeSize, true);
    await scene.pendingSaves;
    const sizeCurve = lifetimeSize.size.values[0].curve[0];
    const sizePoint = sizeCurve.points[0];
    sizeCurve.updatePoint(0, { ...sizePoint, y: 0.25 }, false);
    assert.deepEqual((await saved()).lifetimeSize.size, baseSize);
    edit(['lifetimeSize', 'size'], lifetimeSize.size, particleTypes.PARTICLE_VALUE_3D_DEFAULT, {}, 'discrete', true);
    enable('lifetimeSize', lifetimeSize, false);
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.equal((await saved()).lifetimeSize.size.values[0].curve[0].points[0].y, 0.25);
    await step('undo');
    assert.equal(lifetimeSize.enabled.get(), true);
    assert.equal(lifetimeSize.size.values[0].curve[0].points[0].y, 0.25);
    await step('undo');
    assert.deepEqual((await saved()).lifetimeSize.size, baseSize);
    assert.equal(lifetimeSize.size.values[0].curve[0].points[0].y, 1);
    await step('undo');
    assert.equal(lifetimeSize.enabled.get(), false);
    await step('redo');
    await step('redo');
    await step('redo');

    enable('lifetimeRotation', lifetimeRotation, true);
    edit(['lifetimeRotation', 'angularVelocity'], lifetimeRotation.angularVelocity,
      particleTypes.PARTICLE_VALUE_3D_DEFAULT, { separateAxes: true });
    enable('lifetimeColor', lifetimeColor, true);
    edit(['lifetimeColor', 'color'], lifetimeColor.color, {}, { type: particleTypes.PSColorType.Gradient });
    const alphaId = lifetimeColor.color.gradients[0].addAlphaKey(0.5).id;
    edit(['lifetimeColor', 'color'], lifetimeColor.color, {}, {}, 'discrete', true);
    enable('lifetimeVelocity', lifetimeVelocity, true);
    edit(['lifetimeVelocity', 'speedModifier'], lifetimeVelocity.speedModifier, {}, { value: [2, 1] }, 'typing');
    edit(['lifetimeVelocity', 'speedModifier'], lifetimeVelocity.speedModifier, {}, { value: [25, 1] }, 'typing');
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.equal((await saved()).lifetimeVelocity.speedModifier.value[0], 25);

    await step('undo');
    assert.equal(lifetimeVelocity.speedModifier.value[0], 1);
    assert.equal(lifetimeVelocity.enabled.get(), true);
    await step('undo');
    assert.equal(lifetimeVelocity.enabled.get(), false);
    await step('undo');
    assert.equal(lifetimeColor.color.gradients[0].alphaKeys.some(({ id }) => id === alphaId), false);
    await step('undo');
    assert.equal(lifetimeColor.color.style, particleTypes.PSColorType.Constant);
    await step('undo');
    assert.equal(lifetimeColor.enabled.get(), false);
    await step('undo');
    assert.equal(lifetimeRotation.angularVelocity.separateAxes, false);
    await step('undo');
    assert.equal(lifetimeRotation.enabled.get(), false);
    assert.equal(lifetimeSize.size.values[0].curve[0].points[0].y, 0.25);

    for (let i = 0; i < 7; i++) await step('redo');
    assert.equal(lifetimeRotation.enabled.get(), true);
    assert.equal(lifetimeRotation.angularVelocity.separateAxes, true);
    assert.equal(lifetimeColor.enabled.get(), true);
    assert.equal(lifetimeColor.color.gradients[0].alphaKeys.some(({ id }) => id === alphaId), true);
    assert.equal(lifetimeVelocity.enabled.get(), true);
    assert.equal(lifetimeVelocity.speedModifier.value[0], 25);
  } finally {
    await db.end();
  }
});

test('remaining particle controls replay in order and preserve renderer asset assignments', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Particle controls history scene');
    const { rows: [{ id: materialId }] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Particle material', 1, '{}') returning id",
    );
    const { rows: [{ id: meshId }] } = await db.query(
      "insert into models(name, filename) values ('Particle mesh', 'particle-controls-mesh.fbx') returning id",
    );
    const scene = await Scene.fromDescriptor(main);
    const initial = { renderer: { enabled: true, materialId, meshId, mode: 'Mesh' } };
    const node = await scene.addChild({
      type: 'ParticleSystem', props: { toDescriptor: () => initial },
    }, 'Emitter', scene.root);
    const particle = node.sceneObject.components.ParticleSystem;
    const { maxPoints, space, rendererEnabled } = particleTypes.PARTICLE_SYSTEM_DEFAULTS;

    function edit(path, field, defaultValue, value, grouping = 'discrete') {
      scene.setComponentProperty(node, {
        componentType: 'ParticleSystem', path, grouping, field, defaultValue,
      }, value);
    }
    function gravity(next) {
      const field = particle.gravityModifier;
      edit(['gravityModifier'], {
        get: () => field.toDescriptor(false),
        replace: (descriptor, override) => field.update(descriptor, override),
      }, particleTypes.PARTICLE_VALUE_DEFAULTS.gravityModifier,
      { ...field.toDescriptor(false), value: [next, 0] }, 'typing');
    }
    async function verify(enabled, gravityValue, spaceValue, points) {
      assert.equal(particle.renderer.enabled.get(), enabled);
      assert.equal(particle.gravityModifier.value[0], gravityValue);
      assert.equal(particle.space.get(), spaceValue);
      assert.equal(particle.maxPoints.get(), points);
      const { rows: [{ props }] } = await db.query(
        "select props from components where scene_object_id = $1 and type = 'ParticleSystem'", [node.sceneObject.id],
      );
      assert.deepEqual(props.renderer, { ...initial.renderer, enabled });
      assert.equal(props.gravityModifier?.value[0] ?? 0, gravityValue);
      assert.equal(props.space ?? space, spaceValue);
      assert.equal(props.maxPoints ?? maxPoints, points);
    }
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }

    edit(['maxPoints'], particle.maxPoints, maxPoints, 1, 'typing');
    edit(['maxPoints'], particle.maxPoints, maxPoints, 120, 'typing');
    edit(['space'], particle.space, space, particleTypes.SpaceType.World);
    gravity(1);
    gravity(12);
    edit(['renderer', 'enabled'], particle.renderer.enabled, rendererEnabled, false);
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    await verify(false, 12, particleTypes.SpaceType.World, 120);
    await step('undo');
    await verify(true, 12, particleTypes.SpaceType.World, 120);
    await step('undo');
    await verify(true, 0, particleTypes.SpaceType.World, 120);
    await step('undo');
    await verify(true, 0, space, 120);
    await step('undo');
    await verify(true, 0, space, maxPoints);
    for (let i = 0; i < 4; i++) await step('redo');
    await verify(false, 12, particleTypes.SpaceType.World, 120);
  } finally {
    await db.end();
  }
});

test('component presence replays with property edits and subtree history', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Component presence');
    const scene = await Scene.fromDescriptor(main);
    const node = await scene.addChild(undefined, 'Emitter', scene.root);
    const objectId = node.sceneObject.id;
    const originalColor = [1, 1, 1, 1];
    const editedColor = [0.2, 0.4, 0.8, 1];
    const originalLight = { color: originalColor, ...LIGHT_DEFAULT_ATTENUATION };
    const read = async (type) => (await db.query(
      'select id, props from components where scene_object_id = $1 and type = $2', [objectId, type],
    )).rows[0];
    const step = async (direction) => {
      await scene.stepSceneHistory(direction);
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    };

    await scene.setComponentPresence(node, 'Light', originalLight);
    assert.equal(scene.undoSceneLabel, 'Undo Add Light');
    const [light] = node.renderNode.components;
    assert.equal(light.type, 'Light');
    assert.equal(light.props, node.lightRuntime);
    assert.notEqual(light.props, node.sceneObject.components.Light);
    const { id: lightId } = await read('Light');
    scene.setComponentProperty(node, {
      componentType: 'Light', path: ['color'], grouping: 'gesture', defaultValue: originalColor,
      field: {
        get: () => node.sceneObject.components.Light.color,
        replace: (value) => { node.sceneObject.components.Light.color = value; },
      },
    }, editedColor);
    await scene.setComponentPresence(node, 'Light', null);
    assert.equal(scene.saveErrors.size, 0);
    assert.equal(scene.undoSceneLabel, 'Undo Remove Light');
    assert.equal(node.sceneObject.components.Light, undefined);
    assert.equal(node.renderNode.components.size, 0);
    assert.equal(await read('Light'), undefined);

    await step('undo');
    assert.deepEqual(node.sceneObject.components.Light.color, editedColor);
    assert.equal([...node.renderNode.components][0].props, node.lightRuntime);
    assert.deepEqual([...node.lightRuntime.color], editedColor);
    assert.deepEqual(await read('Light'), { id: lightId, props: { ...originalLight, color: editedColor } });
    await step('undo');
    assert.deepEqual(node.sceneObject.components.Light.color, originalColor);

    // Reject removal during replay if a concurrent edit changed the component.
    const url = `/api/scene-objects/${objectId}/components/Light/property`;
    await expectSuccess(request('PATCH', url, {
      path: ['color'], previous: { value: originalColor }, value: { value: editedColor },
    }));
    await scene.stepSceneHistory('undo');
    assert.match(scene.saveErrors.get('scene-history'), /saved component changed/i);
    assert.equal(scene.undoSceneLabel, 'Undo Add Light');
    assert.deepEqual((await read('Light')).props.color, editedColor);
    await expectSuccess(request('PATCH', url, {
      path: ['color'], previous: { value: editedColor }, value: { value: originalColor },
    }));

    await step('undo');
    await step('undo');
    assert.equal(scene.root.children.length, 0);
    await step('redo');
    await step('redo');
    assert.equal((await read('Light')).id, lightId);
    await step('redo');
    await step('redo');
    assert.equal(await read('Light'), undefined);

    const live = scene.root.children[0];
    const particles = { duration: 4, renderer: { enabled: true } };
    await scene.setComponentPresence(live, 'ParticleSystem', particles);
    assert.equal(live.sceneObject.components.ParticleSystem.duration.get(), 4);
    assert.equal(live.renderNode.components.size, 1);
    const { id: particleId } = await read('ParticleSystem');
    await scene.setComponentPresence(live, 'ParticleSystem', null);
    assert.equal(live.sceneObject.components.ParticleSystem, undefined);
    assert.equal(live.renderNode.components.size, 0);
    await step('undo');
    assert.equal(live.renderNode.components.size, 1);
    assert.deepEqual(await read('ParticleSystem'), { id: particleId, props: particles });
    const reopened = await Scene.fromDescriptor(main);
    assert.equal(reopened.root.children[0].sceneObject.components.ParticleSystem.duration.get(), 4);
    assert.equal(reopened.root.children[0].sceneObject.components.Light, undefined);

    const withLight = await scene.addChild({
      type: 'Light', props: { toDescriptor: () => originalLight },
    }, 'Node created with a Light', scene.root);
    await scene.setComponentPresence(withLight, 'Light', null);
    await step('undo');
    await step('undo');
    assert.equal(scene.root.children.includes(withLight), false);
  } finally {
    await db.end();
  }
});

test('applying a prefab root name updates the Project entry through undo and redo', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Main scene');
    const prefab = await createScene(db, 'Beacon');
    const { rows: [item] } = await db.query(
      "insert into folder_items(name, type, item_id) values ('unknown', 'tree-node', $1) returning id, name",
      [prefab.id],
    );
    item.name = (await expectSuccess(request('GET', '/api/folders'))).find(({ id }) => id === item.id).name;
    assert.equal(item.name, 'Beacon');
    store.project = { getAllItemsOfType: () => [item] };
    const scene = await Scene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const instance = scene.root.children[0];
    const overrideName = 'New Beacon';
    await scene.renameNode(instance, overrideName);
    scene.getApplyTargets(instance, 'name')[0].action();
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);

    async function verify(objectName, sceneName, projectName) {
      const { rows: [saved] } = await db.query(
        'select name from folder_items where id = $1', [item.id],
      );
      assert.equal(saved.name, projectName);
      assert.equal(item.name, sceneName);
      const { rows: [definition] } = await db.query(
        'select scenes.name, scene_objects.name as object_name from scenes join tree_nodes on tree_nodes.id = scenes.root_node_id join scene_objects on scene_objects.id = tree_nodes.scene_object_id where scenes.id = $1',
        [prefab.id],
      );
      assert.deepEqual(definition, { name: sceneName, object_name: objectName });
    }

    await verify(overrideName, overrideName, overrideName);
    await scene.stepSceneHistory('undo');
    assert.equal(scene.saveErrors.size, 0);
    await verify('Beacon', 'Beacon', 'unknown');
    await scene.stepSceneHistory('redo');
    assert.equal(scene.saveErrors.size, 0);
    await verify(overrideName, overrideName, overrideName);
  } finally {
    delete store.project;
    await db.end();
  }
});

test('Mesh schema validates complete boxes and preserves independent override paths', () => {
  const schema = componentDefinitions.createPropertyRegistry().find('Mesh');
  const defaults = { geometry: { type: 'box', ...boxDefinition.defaultBoxDefinition }, castShadows: true };
  assert.deepEqual(JSON.parse(JSON.stringify(schema.encode(schema.decode()))), defaults);
  assert.ok(schema.isGroup('geometry'));
  assert.ok(schema.entries.every(entry => !entry.animatable));
  assert.ok(schema.entries.filter(entry => entry.path[0] === 'geometry').every(entry => !entry.scriptWritable));
  for (const patch of [{ geometry: { width: 2 } }, { materialId: 0, castShadows: false }, { materialId: 27 }]) {
    assert.deepEqual(JSON.parse(JSON.stringify(schema.encodeOverrides(schema.decodeOverrides(patch)))), patch);
  }
  for (const geometry of [{ type: 'unknown' }, { width: 0 }, { height: NaN }, { depth: -1 }, { bevelRadius: -1 },
    { bevelSegments: 1.5 }, { bevelSegments: 65 }, { materialId: 2 }]) {
    assert.throws(() => schema.decodeOverrides({ geometry }));
  }
  for (const data of [{ width: 2 }, { castShadows: 0 }, { materialId: -1 }, { materialId: null },
    { geometry: { bevelRadius: 1e-12 } }]) assert.throws(() => schema.decode(data));
  const modifications = new Map([[12, { sceneObject: { Mesh: { geometry: { width: 4 } } } }]]);
  const fields = inheritance.resolveFields('Mesh', defaults, [{ entry: { modifier: { modifications } },
    pathId: 12, local: true }]);
  assert.equal(fields.get('geometry.width').value, 4);
  assert.equal(fields.get('geometry.width').inherited, 1);
  assert.equal(fields.get('geometry.height').local, false);
});

test('Mesh resolves geometry atomically and keeps authored radius and placement overrides separate', () => {
  const source = { geometry: { height: 0.3, bevelRadius: 0.2 }, materialId: 4 };
  const props = new MeshProps(source);
  const sibling = new MeshProps(source);
  const live = props.runtime;
  const descriptor = () => JSON.parse(JSON.stringify(props.toDescriptor(false)));
  assert.equal(props.toDescriptor(true), undefined);
  assert.equal(live.geometry.bevelRadius, 0.15);
  assert.equal(descriptor().geometry.bevelRadius, 0.2);
  assert.ok(Object.isFrozen(live.geometry));
  assert.notEqual(live.material, sibling.runtime.material);
  assert.equal(live.material.slot, 'Mesh');
  let builds = 0, bindings = 0;
  live.onGeometryChange = () => builds++;
  live.onMaterialChange = () => bindings++;
  const prior = live.geometry;
  props.applyModifications({ geometry: { bevelRadius: 0.25 } }, true);
  assert.equal(props.hasOverrides, true);
  assert.equal(live.geometry, prior);
  assert.deepEqual(JSON.parse(JSON.stringify(props.toDescriptor(true))), { geometry: { bevelRadius: 0.25 } });
  const before = descriptor();
  assert.throws(() => props.applyModifications({ geometry: { width: 1e10 }, materialId: 3, castShadows: false }, true));
  assert.deepEqual(descriptor(), before);
  assert.equal(live.geometry, prior);
  assert.equal(builds + bindings, 0);
  props.applyModifications({ geometry: { height: 1, depth: 2 } }, false);
  assert.equal(builds, 1);
  assert.equal(live.geometry.bevelRadius, 0.25);
  assert.equal(sibling.runtime.geometry.bevelRadius, 0.15);
  const target = {};
  live.bindDrawable(target);
  props.applyModifications({ materialId: 0, castShadows: false }, true);
  assert.equal(builds, 1);
  assert.equal(bindings, 1);
  assert.equal(target.castShadows, false);
  assert.equal(descriptor().materialId, 0);
  assert.equal(live.materialId, undefined);
  const saved = descriptor();
  live.materialId = 8;
  live.castShadows = true;
  live.setGeometry({ ...live.geometry, width: 5 });
  assert.deepEqual(descriptor(), saved);
  props.resetRuntime();
  assert.equal(live.geometry.width, 1);
  assert.equal(live.materialId, undefined);
  assert.equal(target.castShadows, false);
  props.applyModifications({}, false, true);
  assert.equal(props.hasOverrides, false);
  assert.equal(props.toDescriptor(true), undefined);
  assert.deepEqual(descriptor(), JSON.parse(JSON.stringify(componentDefinitions.meshProperties.decode())));
  const flat = live.geometry;
  props.applyModifications({ geometry: { bevelSegments: 32 } }, true);
  assert.equal(live.geometry, flat);
  assert.equal(descriptor().geometry.bevelSegments, 32);
  assert.equal(sibling.runtime.materialId, 4);
});

test('Cube and Mesh exclude one another during load, concurrent addition and history restoration', async () => {
  assert.throws(() => transformNode(1, {}, { Cube: {}, Mesh: {} }), /cannot share/);
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const scene = await createScene(db, 'One mesh');
    const url = '/api/scene-objects/' + scene.objectId + '/components';
    const add = type => request('POST', url, { type, props: {} });
    const presence = (type, value, previous = null, restoreToken) =>
      request('PUT', url + '/' + type + '/presence', { previous, value, restoreToken });
    const results = await Promise.all([add('Cube'), presence('Mesh', {})]);
    assert.equal(results.filter(r => r.ok).length, 1);
    assert.equal(results.filter(r => r.status === 409).length, 1);
    const [first, second] = results[0].ok ? ['Cube', 'Mesh'] : ['Mesh', 'Cube'];
    const editor = await PropertyScene.fromDescriptor(scene);
    await editor.setComponentPresence(editor.root, second, {});
    assert.ok(editor.saveErrors.size);
    assert.equal(editor.sceneUndo.length, 0);
    assert.equal((await add(second)).status, 409);
    const { restoreToken } = await expectSuccess(presence(first, null, {}));
    await expectSuccess(add(second));
    assert.equal((await presence(first, {}, null, restoreToken)).status, 409);
    await expectSuccess(presence(second, null, {}));
    await expectSuccess(presence(first, {}, null, restoreToken));
  } finally {
    await db.end();
  }
});

test('Mesh keeps its displayed geometry and bounds until the latest replacement succeeds', async t => {
  const pending = [];
  t.mock.method(cubeDrawables, 'create', () => {
    const request = Promise.withResolvers();
    pending.push(request);
    return request.promise;
  });
  const parent = transformNode(1, { translate: [5, 1, 0], scale: [-2, 3, 1] });
  const node = transformNode(2, { rotate: [0, 0, Math.PI / 2] }, {
    Mesh: { geometry: { width: 2, height: 4, depth: 6 } },
  });
  parent.addNode(node);
  const props = node.sceneObject.components.Mesh;
  const complete = async index => {
    pending[index].resolve({});
    await new Promise(setImmediate);
  };
  await complete(0);
  const first = node.meshDrawable;
  assert.ok(first);
  const bounds = node.meshWorldBounds;
  const near = (actual, expected) => assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) < 1e-5), actual);
  near(bounds.min, [1, -2, -3]);
  near(bounds.max, [9, 4, 3]);
  const resize = width => props.applyModifications({ geometry: { width } }, false);
  resize(4);
  await Promise.resolve();
  // The old completion is already ahead of the queued replacement.
  pending[1].resolve({});
  resize(5);
  resize(8);
  assert.equal(node.meshLoading, true);
  assert.equal(node.meshRuntime.geometry.width, 8);
  assert.equal(pending.length, 2);
  assert.equal(node.meshDrawable, first);
  near(node.meshWorldBounds.max, [9, 4, 3]);
  await new Promise(globalThis.setImmediate);
  assert.equal(pending.length, 3);
  assert.equal(node.meshDrawable, first);
  node.meshRuntime.castShadows = false;
  await complete(2);
  const second = node.meshDrawable;
  assert.notEqual(second, first);
  assert.equal(first.renderNode, null);
  assert.equal(second.castShadows, false);
  assert.equal(node.meshWorldBounds, bounds);
  near(bounds.max, [9, 13, 3]);
  resize(6);
  await Promise.resolve();
  pending[3].reject(new Error('Material unavailable'));
  await new Promise(setImmediate);
  assert.equal(node.meshLoading, false);
  assert.equal(node.meshDrawable, second);
  assert.ok(node.scene.meshErrors.has(node));
  near(node.meshWorldBounds.max, [9, 13, 3]);
  parent.transformRuntime.setPosition(2, 3, 4);
  near(node.meshWorldBounds.max, [6, 15, 7]);
  resize(10);
  await Promise.resolve();
  node.releaseBindings();
  await complete(4);
  assert.equal(node.scene.meshErrors.size, 0);
  assert.equal(node.meshDrawable, undefined);
  assert.equal(node.meshWorldBounds, undefined);
  assert.equal(node.renderNode.components.size, 0);
});

test('Mesh combines queued geometry with the latest material and drops queued work on disposal', async t => {
  const acquire = t.mock.method(cubeGeometry, 'acquireMesh');
  const node = transformNode(1, {}, { Mesh: { geometry: { width: 1 } } });
  assert.equal(acquire.mock.callCount(), 1);
  await new Promise(globalThis.setImmediate);
  const props = node.sceneObject.components.Mesh;
  const change = (width, materialId) => props.applyModifications({ geometry: { width }, materialId }, false);
  change(2, 1);
  change(3, 2);
  assert.equal(node.meshLoading, true);
  assert.equal(acquire.mock.callCount(), 1);
  await new Promise(globalThis.setImmediate);
  assert.equal(acquire.mock.callCount(), 2);
  assert.equal(node.meshDrawable.material, 2);
  assert.equal(node.meshWorldBounds.max[0], 1.5);
  node.meshRuntime.materialId = 3;
  assert.equal(acquire.mock.callCount(), 3);
  await new Promise(globalThis.setImmediate);
  change(4, 4);
  node.releaseBindings();
  await new Promise(globalThis.setImmediate);
  assert.equal(acquire.mock.callCount(), 3);
  assert.equal(node.meshLoading, false);
  assert.equal(node.meshDrawable, undefined);
});

test('Mesh bounds outstanding drawable preparation across separate edit turns', async t => {
  const requests = [];
  const flush = () => new Promise(globalThis.setImmediate);
  t.mock.method(cubeDrawables, 'create', (_, material) => {
    const request = Promise.withResolvers();
    requests.push({ ...request, material });
    return request.promise;
  });
  const node = transformNode(1, {}, { Mesh: { geometry: { width: 1 }, materialId: 1 } });
  const props = node.sceneObject.components.Mesh;
  requests[0].resolve({});
  await flush();
  const visible = node.meshDrawable;
  const edit = async (width, materialId) => {
    props.applyModifications({ geometry: { width }, materialId }, true);
    await Promise.resolve();
    assert.equal(node.meshRuntime.geometry.width, width);
    assert.equal(node.meshLoading, true);
    assert.equal(node.meshDrawable, visible);
  };
  for (let i = 2; i <= 301; i++) await edit(i, 1);
  assert.equal(requests.length - 1, 1);
  await edit(302, 2);
  assert.equal(requests[2].material, 2);
  for (let i = 303; i <= 602; i++) await edit(i, i);
  assert.equal(requests.length - 1, 2);
  requests[2].reject(new Error('Superseded material'));
  await flush();
  assert.equal(node.scene.meshErrors.size, 0);
  assert.equal(requests.length, 4);
  assert.equal(requests[3].material, 602);
  requests[3].resolve({});
  await flush();
  assert.equal(node.meshLoading, false);
  assert.equal(node.meshWorldBounds.max[0], 301);
  const latest = node.meshDrawable;
  requests[1].resolve({});
  await flush();
  assert.equal(node.meshDrawable, latest);

  for (const id of [3, 4, 5]) node.meshRuntime.materialId = id;
  assert.equal(requests.length, 6);
  assert.equal(node.meshLoading, true);
  node.releaseBindings();
  requests[4].resolve({});
  requests[5].reject(new Error('Disposed material'));
  await flush();
  assert.equal(requests.length, 6);
  assert.equal(node.meshDrawable, undefined);
  assert.equal(node.scene.meshErrors.size, 0);
});

test('Mesh descriptors survive saves, guarded edits, component history and subtree restoration', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const scene = await createScene(db, 'Mesh storage');
    const url = '/api/scene-objects/' + scene.objectId + '/components/Mesh';
    const { rows: [{ id: materialId }] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Mesh material', 1, '[]') returning id",
    );
    const props = new MeshProps({ geometry: { height: 0.3, bevelRadius: 0.2 }, materialId, castShadows: false });
    props.runtime.materialId = 12;
    props.runtime.castShadows = true;
    const saved = structuredClone(props.toDescriptor(false));
    const base = await PropertyScene.fromDescriptor(scene);
    await base.setComponentPresence(base.root, 'Mesh', saved);
    const reopen = async () => (await PropertyScene.fromDescriptor(scene)).root.sceneObject.components.Mesh;
    const loaded = await reopen();
    assert.equal(loaded.runtime.geometry.bevelRadius, 0.15);
    assert.equal(loaded.geometry.bevelRadius.get(), 0.2);
    assert.equal(loaded.runtime.materialId, materialId);
    assert.equal(loaded.runtime.castShadows, false);
    assert.deepEqual(structuredClone(loaded.toDescriptor(false)), saved);
    await base.stepSceneHistory('undo');
    assert.equal(await reopen(), undefined);
    await base.stepSceneHistory('redo');
    assert.deepEqual(structuredClone((await reopen()).toDescriptor(false)), saved);

    const invalid = [
      { modelId: 9, materials: {} }, { geometry: null }, { geometry: [] }, { width: 1 },
      { castShadows: 0 }, { materialId: '0' }, { materialId: null }, { materialId: -1 }, { materialId: 1.5 },
      ...[{ type: 'unknown' }, { width: 0 }, { height: -1 }, { width: 1e40 }, { depth: 1e-50 },
        { radius: 1 }, { bevelSegments: 1.2 }, { bevelSegments: 65 }, { bevelSegments: 0 }, { bevelRadius: -1 },
        { bevelRadius: 0.499999999 }, { bevelRadius: 1e-7, bevelSegments: 64 },
        { width: 10000, height: 0.1, depth: 10000, bevelRadius: 0.001, bevelSegments: 64 },
      ].map(geometry => ({ geometry })),
    ];
    for (const data of invalid) {
      assert.throws(() => componentDefinitions.meshProperties.decode(data));
      assert.equal((await request('PATCH', url, data)).status, 422, JSON.stringify(data));
    }
    assert.equal((await request('PATCH', url, { materialId: 2147483647 })).status, 409);
    assert.deepEqual(structuredClone((await reopen()).toDescriptor(false)), saved);
    const change = (key, previous, value) => ({ path: ['geometry', key], previous: { value: previous }, value: { value } });
    const width = change('width', 1, 10000);
    const radius = change('bevelRadius', 0.2, 0.001);
    assert.equal((await request('PATCH', url + '/properties', { changes: [width, radius] })).status, 422);
    assert.deepEqual(structuredClone((await reopen()).toDescriptor(false)), saved);
    await expectSuccess(request('PATCH', url + '/property', width));
    assert.equal((await request('PATCH', url + '/property', width)).status, 409);
    await expectSuccess(request('PATCH', url + '/properties', {
      changes: [radius, change('width', 10000, 2)],
    }));
    assert.equal((await reopen()).runtime.geometry.bevelRadius, 0.001);

    const empty = await createScene(db, 'Mesh addition');
    const endpoint = '/api/scene-objects/' + empty.objectId + '/components';
    const bad = { type: 'Mesh', props: { id: 1, materials: {} } };
    assert.equal((await request('POST', endpoint, bad)).status, 422);
    assert.equal((await request('PUT', endpoint + '/Mesh/presence', { previous: null, value: bad.props })).status, 422);
    assert.equal((await request('POST', '/api/scene-objects/' + empty.id, {
      ...ordinaryParent(empty.rootNodeId), name: 'Invalid', component: bad,
    })).status, 422);
    await expectSuccess(request('POST', endpoint, { type: 'Mesh', props: {} }));
    const parent = await PropertyScene.fromDescriptor(empty);
    assert.equal(parent.root.sceneObject.components.Mesh.geometry.width.get(), 1);
    const child = await parent.addChild({ type: 'Mesh', props }, 'Board', parent.root);
    assert.deepEqual(structuredClone(child.sceneObject.components.Mesh.toDescriptor(false)), saved);
    await parent.deleteNode(child);
    await parent.stepSceneHistory('undo');
    const restored = (await PropertyScene.fromDescriptor(empty)).root.children[0];
    assert.deepEqual(structuredClone(restored.sceneObject.components.Mesh.toDescriptor(false)), saved);
  } finally {
    await db.end();
  }
});

test('Mesh live edits save once, reject invalid prefixes and preserve nested material overrides', async t => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Panel');
    const rig = await createScene(db, 'Stand');
    const world = await createScene(db, 'Workshop');
    const { rows: [{ id: materialId }] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Steel', 1, '[]') returning id",
    );
    await expectSuccess(request('POST', '/api/scene-objects/' + leaf.objectId + '/components',
      { type: 'Mesh', props: { materialId } }));
    for (const [parent, sub] of [[rig, leaf], [world, rig]]) {
      await expectSuccess(request('POST', '/api/tree-nodes/' + parent.id, {
        ...ordinaryParent(parent.rootNodeId), subSceneId: sub.id,
      }));
    }
    const fields = inspectorModules()['./Fields/ComponentFields'].meshFields;
    const scene = await PropertyScene.fromDescriptor(world);
    const node = scene.root.children[0].children[0];
    const owner = node.sceneObject.components.Mesh;
    const target = fields.depth.target(owner, node);
    const writes = t.mock.method(Http.default, 'put');
    const flush = () => new Promise(globalThis.setImmediate);
    await flush();
    for (const stage of ['queued', 'preparing', 'published']) {
      const cancel = scene.beginPropertyEdit(node, target);
      assert.ok(cancel.preview(4));
      assert.equal(scene.canUndoScene, true);
      if (stage === 'preparing') await Promise.resolve();
      if (stage === 'published') await flush();
      assert.equal(node.meshLoading, stage !== 'published');
      assert.equal(node.meshWorldBounds.max[2], stage === 'published' ? 2 : 0.5);
      cancel.cancel();
      await flush();
      await scene.pendingSaves;
      assert.equal(writes.mock.callCount(), 0);
      assert.equal(scene.sceneUndo.length, 0);
      assert.equal(scene.canUndoScene, false);
      assert.equal(owner.geometry.depth.override, false);
      assert.equal(node.meshRuntime.geometry.depth, 1);
      assert.equal(node.meshWorldBounds.max[2], 0.5);
    }
    const bad = scene.beginPropertyEdit(node, target);
    assert.ok(bad.preview(3));
    assert.equal(bad.preview(0), false);
    bad.invalidate();
    assert.equal(owner.runtime.geometry.depth, 3);
    await scene.stepSceneHistory('undo');
    assert.equal(owner.runtime.geometry.depth, 1);
    assert.equal(writes.mock.callCount(), 0);
    assert.equal(scene.canUndoScene, false);

    const edit = scene.beginPropertyEdit(node, target);
    for (const value of [2, 2.5, 2.55]) assert.ok(edit.preview(value));
    assert.equal(writes.mock.callCount(), 0);
    assert.equal(node.meshLoading, true);
    assert.ok(edit.commit());
    await scene.pendingSaves;
    await flush();
    assert.equal(node.meshWorldBounds.max[2], 2.55 / 2);
    assert.equal(writes.mock.callCount(), 1);
    assert.equal(scene.sceneUndo.length, 1);
    scene.setComponentProperty(node, fields.materialId.target(owner, node), 0);
    await scene.pendingSaves;
    const saved = async () => (await PropertyScene.fromDescriptor(world)).root.children[0].children[0]
      .sceneObject.components.Mesh;
    assert.deepEqual(structuredClone((await saved()).toDescriptor(true)), { geometry: { depth: 2.55 }, materialId: 0 });
    scene.getApplyTargets(node, 'Mesh', 'materialId').find(item => item.label === 'Revert Override').action();
    await scene.pendingSaves;
    assert.equal(owner.runtime.materialId, materialId);
    assert.deepEqual(structuredClone((await saved()).toDescriptor(true)), { geometry: { depth: 2.55 } });
    await scene.stepSceneHistory('undo');
    assert.equal(owner.materialId.get(), 0);
    await scene.stepSceneHistory('redo');
    assert.equal(owner.runtime.materialId, materialId);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('Mesh dispatch uses the selected defaults, validation, cache identity and builder', () => {
  const { resolveGeometry, buildGeometry } = shapeRegistry;
  const plate = meshSchema.meshProperties.decode({ geometry: { type: 'testPlate' } }).geometry;
  const resolved = resolveGeometry(plate);
  assert.equal(resolved.key, 'testPlate:0.125');
  assert.equal(buildGeometry(resolved.geometry), 0.125);
  assert.notEqual(resolveGeometry({ ...plate, height: 1 }).key, resolved.key);
  assert.throws(() => resolveGeometry({ ...plate, depth: 2 }));
  assert.throws(() => resolveGeometry({ type: 'constructor' }));
  const props = new MeshProps({ geometry: { ...plate, height: 3 } });
  props.applyModifications({ geometry: { type: 'testPlate' } }, true);
  assert.deepEqual(structuredClone(props.geometry.settings), structuredClone(plate));
  props.applyModifications({ geometry: { type: 'box' } }, false);
  assert.equal(props.geometry.height.get(), 1);
  assert.equal(props.hasOverrides, false);
});

test('Mesh profiles are atomic frozen snapshots with effective, ordered cache keys', () => {
  const point = (radius, height, sharp = false) => ({ radius, height, sharp });
  const profile = [point(0, -1), point(1, 0, true), point(0.5, 0), point(1, 1)];
  const descriptor = { geometry: { type: 'lathe', profile } };
  const props = new MeshProps(descriptor);
  const authored = props.geometry.profile.get();
  const live = props.runtime.geometry;
  const saved = props.toDescriptor(false);
  const original = structuredClone(profile);
  const target = editing.meshTarget('profile')(props);
  assert.equal(target.validate(original), true);
  assert.equal(target.validate([original[0]]), false);
  const warm = profileKeyCount;
  for (let i = 0; i < 100; i++) assert.equal(props.runtime.geometry, live);
  assert.equal(profileKeyCount, warm);
  profile[1].radius = 10;
  profile.pop();
  for (const snapshot of [authored, live.profile, saved.geometry.profile, definitions.shapes.lathe.defaults.profile]) {
    assert.ok(Object.isFrozen(snapshot) && snapshot.every(Object.isFrozen));
  }
  assert.deepEqual(structuredClone(saved.geometry.profile), original);
  assert.deepEqual(structuredClone(authored), original);
  assert.deepEqual(structuredClone(live.profile), original);
  assert.equal(live.capBottom, false);
  assert.equal(saved.geometry.capBottom, true);
  assert.equal(meshSchema.meshProperties.isGroup('geometry.profile'), false);
  const key = patch => shapeRegistry.resolveGeometry({ ...saved.geometry, ...patch }).key;
  const initial = key({});
  const moved = original.map(({ radius, height, sharp }, i) =>
    ({ sharp: i === 0 || i === 3 || sharp, height: height + 10, radius }));
  assert.equal(key({ profile: moved, capBottom: false }), initial);
  for (const patch of [
    { radialSegments: 8 }, { capTop: false }, { profile: [original[0], original[2], original[1], original[3]] },
    { profile: original.map(p => ({ ...p, sharp: false })) },
    { profile: original.map(p => ({ ...p, height: p.height * 2 })) },
    { profile: original.map(p => ({ ...p, radius: p.radius * 2 })) },
  ]) assert.notEqual(key(patch), initial);
  let changes = 0;
  props.runtime.onGeometryChange = () => changes++;
  target.field.replace(moved, true);
  assert.equal(changes, 0);
  assert.equal(props.runtime.geometry, live);
  const overrides = props.toDescriptor(true);
  assert.deepEqual(structuredClone(overrides), { geometry: { profile: moved } });
  moved[1].height = 500;
  assert.equal(props.geometry.profile.get()[1].height, 10);
  const replacement = [point(1, 0), point(2, 1)];
  props.applyModifications({ geometry: { profile: replacement } }, true);
  assert.equal(changes, 1);
  assert.equal(overrides.geometry.profile[1].height, 10);
  assert.deepEqual(structuredClone(props.runtime.geometry.profile), replacement);
  assert.throws(() => definitions.defineShape('bad', { profile: [] }, x => x, x => x));
  for (const shape of Object.values(definitions.shapes)) {
    if (['lathe', 'extrusion', 'sweep'].includes(shape.type)) continue;
    const { geometry, key: scalar } = shape.resolve(shape.defaults);
    assert.equal(scalar, [shape.type, ...shape.keys.map(k => geometry[k])].join(':'));
  }
});

test('Editor and server validators agree for registered Lathe profiles', () => {
  class Exception extends Error {
    constructor(message, options) { super(message); this.status = options.status; }
  }
  const server = load(join(serverRepo, 'app/services/MeshShapes.ts'), {
    '@adonisjs/core/exceptions': { Exception },
    './ExtrusionDefinition.js': load(join(serverRepo, 'app/services/ExtrusionDefinition.ts')),
  });
  const point = (radius, height) => ({ radius, height, sharp: false });
  const a = point(1, 0), b = point(1, 1), c = point(2, 1), d = point(2, 2);
  const series = n => Array.from({ length: n }, (_, i) => point(1, i));
  const decode = patch => meshSchema.meshProperties.decode({ geometry: { type: 'lathe', ...patch } });
  for (const patch of [
    {}, { profile: series(256), radialSegments: 512 }, { profile: [a, b, c, d] },
    { profile: [point(0, -1), a, point(0, 1)] },
    { profile: [a, b, c], capTop: false }, { profile: [point(2, 0), a, b], capBottom: false },
  ]) {
    server.validateShape({ type: 'lathe', ...patch });
    const settings = decode(patch);
    const restored = meshSchema.meshProperties.decode(meshSchema.meshProperties.encode(settings));
    assert.deepEqual(structuredClone(restored), structuredClone(settings));
  }
  for (const profile of [
    null, {}, [], [a], series(257), [a, , b], [a, null, b], [a, { radius: 1, height: 1 }],
    [a, { ...b, other: true }], [a, { ...b, sharp: 1 }], [a, point('1', 1)], [a, point(-1, 1)],
    [a, point(Infinity, 1)], [a, point(1, NaN)], [a, point(0, 0.5), b], [point(0, 0), point(0, 1)],
    [a, a, b], [a, c, b, c, d], [a, d, b], [a, b, c], [point(2, 0), a, b],
    [point(1 + 2 ** -24 - 1e-9, 0), point(1 + 2 ** -24 + 1e-9, 0), b],
    [a, point(1, 1e-12), b], [a, point(1 + 1e-12, 1)], [a, b, point(1e12, 2)],
  ]) {
    assert.throws(() => decode({ profile }));
    assert.throws(() => server.validateShape({ type: 'lathe', profile }), { status: 422 });
  }
  for (const patch of [{ capTop: 1 }, { radialSegments: 2 }, { depth: 1 }]) {
    assert.throws(() => decode(patch));
    assert.throws(() => server.validateShape({ type: 'lathe', ...patch }), { status: 422 });
  }
  for (const geometry of [{ type: 'unknown' }, { type: 'box', profile: [a, b] }]) {
    assert.throws(() => meshSchema.meshProperties.decode({ geometry }));
    assert.throws(() => server.validateShape(geometry), { status: 422 });
  }
});

test('Mesh shape replacement is atomic across save, reload, history and nested prefab overrides', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Shape leaf');
    const rig = await createScene(db, 'Shape rig');
    const world = await createScene(db, 'Shape world');
    const original = { width: 4, height: 2, bevelRadius: 0.1 };
    const cylinder = { type: 'cylinder', radius: 0.5, height: 1, radialSegments: 32, capTop: true, capBottom: true,
      bevelRadius: 0, bevelSegments: 3 };
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Mesh';
    for (const invalid of [
      { profile: lathe.defaultLatheDefinition.profile },
      { width: 1 }, { radius: 0 }, { radius: 1e-45 }, { radius: 1e39 }, { height: -1 }, { height: 1e-49 },
      { bevelRadius: -1 }, { bevelSegments: 0 }, { bevelSegments: 65 }, { bevelSegments: 1.5 },
      { bevelRadius: 1e-9 }, { bevelRadius: 0.499999999 }, { bevelRadius: 0.00001, bevelSegments: 64 },
      { radialSegments: 2 }, { radialSegments: 513 }, { radialSegments: 3.5 }, { capTop: 1 }, { capBottom: 'false' },
    ]) {
      const value = { geometry: { ...cylinder, ...invalid } };
      assert.throws(() => meshSchema.meshProperties.decode(value));
      assert.equal((await request('PUT', url + '/presence', { previous: null, value })).status, 422);
    }
    await expectSuccess(request('PUT', url + '/presence', {
      previous: null, value: { geometry: original, castShadows: false, materialId: 0 },
    }));
    for (const [parent, sub] of [[rig, leaf], [world, rig]]) {
      await expectSuccess(request('POST', '/api/tree-nodes/' + parent.id, {
        ...ordinaryParent(parent.rootNodeId), subSceneId: sub.id,
      }));
    }
    const scene = await PropertyScene.fromDescriptor(leaf);
    const root = scene.root;
    const owner = root.sceneObject.components.Mesh;
    const runtime = owner.runtime;
    const saved = async () => (await PropertyScene.fromDescriptor(leaf)).root.sceneObject.components.Mesh;
    const descriptor = mesh => structuredClone(mesh.toDescriptor(false));
    const before = descriptor(owner);
    runtime.castShadows = true;
    await scene.changeMeshShape(root, 'cylinder');
    assert.equal(scene.saveErrors.size, 0);
    assert.equal(scene.sceneUndo.length, 1);
    assert.equal(owner.runtime, runtime);
    assert.equal(runtime.castShadows, true);
    assert.deepEqual(descriptor(owner), { ...before, geometry: cylinder });
    assert.deepEqual(descriptor(await saved()), descriptor(owner));
    await scene.stepSceneHistory('undo');
    assert.deepEqual(descriptor(owner), before);
    await scene.stepSceneHistory('redo');
    assert.deepEqual(descriptor(owner).geometry, cylinder);
    await scene.stepSceneHistory('undo');

    const outer = await PropertyScene.fromDescriptor(world);
    const node = outer.root.children[0].children[0];
    const mesh = node.sceneObject.components.Mesh;
    const fields = inspectorModules()['./Fields/ComponentFields'].meshFields;
    outer.setComponentProperty(node, fields.width.target(mesh, node), 7);
    await outer.pendingSaves;
    assert.equal(mesh.geometry.width.override, true);
    await scene.changeMeshShape(root, 'cylinder');
    assert.match(scene.saveErrors.get('mesh-shape'), /Shape world.*width/);
    assert.equal(scene.sceneUndo.length, 0);
    assert.deepEqual(descriptor(owner), before);
    assert.deepEqual(descriptor(await saved()), before);
    const middle = await PropertyScene.fromDescriptor(rig);
    await middle.changeMeshShape(middle.root.children[0], 'cylinder');
    assert.match(middle.saveErrors.get('mesh-shape'), /Shape world.*width/);
    assert.equal(middle.sceneUndo.length, 0);

    await outer.changeMeshShape(node, 'cylinder');
    assert.equal(outer.saveErrors.size, 0);
    assert.deepEqual(structuredClone(mesh.toDescriptor(true)), { geometry: cylinder });
    const act = async label => {
      outer.getApplyTargets(node, 'Mesh', 'geometry.height').find(item => item.label.startsWith(label)).action();
      await outer.pendingSaves;
      assert.equal(outer.saveErrors.size, 0);
    };
    await act('Revert Override');
    assert.deepEqual(descriptor(mesh), before);
    await outer.stepSceneHistory('undo');
    assert.deepEqual(descriptor(mesh).geometry, cylinder);
    await act('Apply as override');
    assert.equal(mesh.hasOverrides, false);
    assert.deepEqual(descriptor(mesh).geometry, cylinder);
    await outer.stepSceneHistory('undo');
    assert.equal(mesh.geometry.type.override, true);
    await act('Apply to');
    assert.equal(mesh.hasOverrides, false);
    assert.deepEqual(descriptor(await saved()).geometry, cylinder);
    await outer.stepSceneHistory('undo');
    assert.deepEqual(descriptor(await saved()), before);
    assert.equal(mesh.geometry.type.override, true);
    await outer.stepSceneHistory('undo');
    assert.equal(mesh.geometry.width.get(), 7);
    assert.equal(mesh.geometry.width.override, true);
    await outer.stepSceneHistory('undo');
    outer.setComponentProperty(node, fields.height.target(mesh, node), 5);
    await outer.pendingSaves;
    await scene.changeMeshShape(root, 'cylinder');
    assert.equal(scene.saveErrors.size, 0);
    assert.deepEqual(descriptor(await saved()).geometry, cylinder);
    const reopened = await PropertyScene.fromDescriptor(world);
    const placed = reopened.root.children[0].children[0];
    const inherited = placed.sceneObject.components.Mesh;
    assert.deepEqual(descriptor(inherited).geometry, { ...cylinder, height: 5 });
    reopened.getApplyTargets(placed, 'Mesh', 'geometry.height').at(-1).action();
    await reopened.pendingSaves;
    assert.deepEqual(descriptor(inherited).geometry, cylinder);
    reopened.setComponentProperty(placed, fields.capBottom.target(inherited, placed), false);
    await reopened.pendingSaves;
    const instance = (await PropertyScene.fromDescriptor(world)).root.children[0].children[0];
    assert.deepEqual(structuredClone(instance.sceneObject.components.Mesh.toDescriptor(true)),
      { geometry: { capBottom: false } });
    assert.equal((await saved()).runtime.geometry.capBottom, true);
    await scene.changeMeshShape(root, 'box');
    assert.match(scene.saveErrors.get('mesh-shape'), /Shape world.*capBottom/);
    reopened.getApplyTargets(placed, 'Mesh', 'geometry.capBottom')[0].action();
    await reopened.pendingSaves;
    assert.equal((await saved()).runtime.geometry.capBottom, false);
    await reopened.stepSceneHistory('undo');
    assert.equal((await saved()).runtime.geometry.capBottom, true);
    assert.equal(inherited.geometry.capBottom.override, true);
    reopened.setComponentProperty(placed, fields.bevelRadius.target(inherited, placed), 0.75);
    await reopened.pendingSaves;
    reopened.setComponentProperty(placed, fields.bevelSegments.target(inherited, placed), 6);
    await reopened.pendingSaves;
    const rim = (await PropertyScene.fromDescriptor(world)).root.children[0].children[0].sceneObject.components.Mesh;
    assert.deepEqual(structuredClone(rim.toDescriptor(true)), {
      geometry: { capBottom: false, bevelRadius: 0.75, bevelSegments: 6 },
    });
    assert.equal(rim.runtime.geometry.bevelRadius, 0.5);
    reopened.getApplyTargets(placed, 'Mesh', 'geometry.bevelRadius')[0].action();
    await reopened.pendingSaves;
    assert.equal((await saved()).geometry.bevelRadius.get(), 0.75);
    assert.equal(inherited.geometry.bevelRadius.override, false);
    assert.equal(inherited.geometry.bevelSegments.override, true);
    reopened.setComponentProperty(placed, fields.radius.target(inherited, placed), 1);
    await reopened.pendingSaves;
    assert.equal(inherited.runtime.geometry.bevelRadius, 0.75);
    assert.equal(reopened.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('Cone validates both radii and preserves cap choices across prefab edits, Apply and history', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Shade');
    const world = await createScene(db, 'Lamps');
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Mesh/presence';
    for (const invalid of [
      { bottomRadius: 0 }, { topRadius: -1 }, { topRadius: 0.500000001 }, { bottomRadius: 1e-45 },
      { topRadius: 1e40 }, { height: 0 }, { radialSegments: 513 }, { radialSegments: 2.5 },
      { capTop: 1 }, { capBottom: 'false' }, { bevelRadius: 0 }, { radius: 1 },
    ]) {
      const value = { geometry: { type: 'cone', ...invalid } };
      assert.throws(() => meshSchema.meshProperties.decode(value));
      assert.equal((await request('PUT', url, { previous: null, value })).status, 422);
    }
    await expectSuccess(request('PUT', url, { previous: null, value: { geometry: { type: 'cone' } } }));
    for (let i = 0; i < 2; i++) {
      await expectSuccess(request('POST', '/api/tree-nodes/' + world.id, {
        ...ordinaryParent(world.rootNodeId), subSceneId: leaf.id,
      }));
    }
    const scene = await PropertyScene.fromDescriptor(world);
    const [node, sibling] = scene.root.children;
    const mesh = node.sceneObject.components.Mesh;
    const fields = inspectorModules()['./Fields/ComponentFields'].meshFields;
    const set = async (key, value) => {
      scene.setComponentProperty(node, fields[key].target(mesh, node), value);
      await scene.pendingSaves;
      assert.equal(scene.saveErrors.size, 0);
    };
    const original = mesh.runtime.geometry;
    assert.equal(mesh.geometry.capTop.get(), true);
    assert.equal(original.capTop, false);
    await set('capTop', false);
    assert.equal(mesh.runtime.geometry, original);
    await set('topRadius', 0.25);
    assert.equal(mesh.runtime.geometry.capTop, false);
    assert.equal(sibling.meshRuntime.geometry.topRadius, 0);
    const saved = (await PropertyScene.fromDescriptor(world)).root.children[0].sceneObject.components.Mesh;
    assert.deepEqual(structuredClone(saved.toDescriptor(true)), { geometry: { capTop: false, topRadius: 0.25 } });
    scene.getApplyTargets(node, 'Mesh', 'geometry.topRadius')[0].action();
    await scene.pendingSaves;
    assert.equal(sibling.meshRuntime.geometry.topRadius, 0.25);
    assert.equal(sibling.meshRuntime.geometry.capTop, true);
    assert.equal(mesh.runtime.geometry.capTop, false);
    await scene.stepSceneHistory('undo');
    assert.equal(mesh.geometry.topRadius.override, true);
    assert.equal(sibling.meshRuntime.geometry.topRadius, 0);
    await scene.stepSceneHistory('redo');
    scene.getApplyTargets(node, 'Mesh', 'geometry.capTop').at(-1).action();
    await scene.pendingSaves;
    assert.equal(mesh.runtime.geometry.capTop, true);
    assert.equal(mesh.hasOverrides, false);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('Sphere validates limits and preserves independent prefab detail and radius overrides', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Finial');
    const world = await createScene(db, 'Pair');
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Mesh/presence';
    for (const invalid of [
      { radius: 0 }, { radius: -1 }, { radius: 1e40 }, { radius: 1e-42, verticalSegments: 256 },
      { verticalSegments: 1 }, { verticalSegments: 257 }, { verticalSegments: 3.5 },
      { radialSegments: 2 }, { radialSegments: 513 }, { height: 1 }, { capTop: true }, { bevelRadius: 0 },
    ]) {
      const value = { geometry: { type: 'sphere', ...invalid } };
      assert.throws(() => meshSchema.meshProperties.decode(value));
      assert.equal((await request('PUT', url, { previous: null, value })).status, 422);
    }
    await expectSuccess(request('PUT', url, { previous: null, value: { geometry: { type: 'sphere' } } }));
    for (let i = 0; i < 2; i++) {
      await expectSuccess(request('POST', '/api/tree-nodes/' + world.id, {
        ...ordinaryParent(world.rootNodeId), subSceneId: leaf.id,
      }));
    }
    const scene = await PropertyScene.fromDescriptor(world);
    const [node, sibling] = scene.root.children;
    const mesh = node.sceneObject.components.Mesh;
    const fields = inspectorModules()['./Fields/ComponentFields'].meshFields;
    assert.deepEqual(structuredClone(mesh.runtime.geometry),
      { type: 'sphere', radius: 0.5, radialSegments: 32, verticalSegments: 16 });
    for (const [key, value] of [['radius', 2], ['verticalSegments', 11]]) {
      scene.setComponentProperty(node, fields[key].target(mesh, node), value);
      await scene.pendingSaves;
    }
    const saved = (await PropertyScene.fromDescriptor(world)).root.children[0].sceneObject.components.Mesh;
    assert.deepEqual(structuredClone(saved.toDescriptor(true)), { geometry: { radius: 2, verticalSegments: 11 } });
    const source = await PropertyScene.fromDescriptor(leaf);
    await source.changeMeshShape(source.root, 'cylinder');
    assert.match(source.saveErrors.get('mesh-shape'), /Pair.*verticalSegments/);
    scene.getApplyTargets(node, 'Mesh', 'geometry.verticalSegments')[0].action();
    await scene.pendingSaves;
    assert.equal(sibling.meshRuntime.geometry.verticalSegments, 11);
    assert.equal(sibling.meshRuntime.geometry.radius, 0.5);
    await scene.stepSceneHistory('undo');
    assert.equal(sibling.meshRuntime.geometry.verticalSegments, 16);
    assert.equal(mesh.geometry.verticalSegments.override, true);
    await scene.stepSceneHistory('redo');
    scene.getApplyTargets(node, 'Mesh', 'geometry.radius').at(-1).action();
    await scene.pendingSaves;
    assert.equal(mesh.hasOverrides, false);
    assert.equal(mesh.runtime.geometry.radius, 0.5);
    assert.equal(mesh.runtime.geometry.verticalSegments, 11);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('Capsule validates limits and preserves independent prefab detail and radius overrides', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Bolster');
    const world = await createScene(db, 'Pair');
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Mesh/presence';
    for (const invalid of [
      { radius: 0 }, { radius: -1 }, { radius: 1e40 }, { radius: 1e-42, hemisphereSegments: 128 },
      { hemisphereSegments: 0 }, { hemisphereSegments: 129 }, { hemisphereSegments: 3.5 },
      { radialSegments: 2 }, { radialSegments: 513 }, { height: 0 }, { height: 1e15 }, { height: 1.00000001 },
      { verticalSegments: 8 }, { capTop: true }, { bevelRadius: 0 },
    ]) {
      const value = { geometry: { type: 'capsule', ...invalid } };
      assert.throws(() => meshSchema.meshProperties.decode(value));
      assert.equal((await request('PUT', url, { previous: null, value })).status, 422);
    }
    await expectSuccess(request('PUT', url, { previous: null, value: { geometry: { type: 'capsule' } } }));
    const source = await PropertyScene.fromDescriptor(leaf);
    const height = inspectorModules()['./Fields/ComponentFields'].meshFields.height;
    source.setComponentProperty(source.root, height.target(source.root.sceneObject.components.Mesh, source.root), 1);
    await source.pendingSaves;
    assert.equal((await PropertyScene.fromDescriptor(leaf)).root.meshRuntime.geometry.height, 1);
    await source.stepSceneHistory('undo');
    assert.equal(source.root.meshRuntime.geometry.height, 2);
    for (let i = 0; i < 2; i++) {
      await expectSuccess(request('POST', '/api/tree-nodes/' + world.id, {
        ...ordinaryParent(world.rootNodeId), subSceneId: leaf.id,
      }));
    }
    const scene = await PropertyScene.fromDescriptor(world);
    const [node, sibling] = scene.root.children;
    const mesh = node.sceneObject.components.Mesh;
    const fields = inspectorModules()['./Fields/ComponentFields'].meshFields;
    assert.deepEqual(structuredClone(mesh.runtime.geometry),
      { type: 'capsule', radius: 0.5, height: 2, radialSegments: 32, hemisphereSegments: 8 });
    for (const [key, value] of [['radius', 2], ['hemisphereSegments', 11]]) {
      scene.setComponentProperty(node, fields[key].target(mesh, node), value);
      await scene.pendingSaves;
    }
    assert.equal(mesh.runtime.geometry.height, 4);
    const saved = (await PropertyScene.fromDescriptor(world)).root.children[0].sceneObject.components.Mesh;
    assert.deepEqual(structuredClone(saved.toDescriptor(true)), { geometry: { radius: 2, hemisphereSegments: 11 } });
    await source.changeMeshShape(source.root, 'cylinder');
    assert.match(source.saveErrors.get('mesh-shape'), /Pair.*hemisphereSegments/);
    scene.getApplyTargets(node, 'Mesh', 'geometry.hemisphereSegments')[0].action();
    await scene.pendingSaves;
    assert.equal(sibling.meshRuntime.geometry.hemisphereSegments, 11);
    assert.equal(sibling.meshRuntime.geometry.radius, 0.5);
    await scene.stepSceneHistory('undo');
    assert.equal(sibling.meshRuntime.geometry.hemisphereSegments, 8);
    assert.equal(mesh.geometry.hemisphereSegments.override, true);
    await scene.stepSceneHistory('redo');
    scene.getApplyTargets(node, 'Mesh', 'geometry.radius').at(-1).action();
    await scene.pendingSaves;
    assert.equal(mesh.hasOverrides, false);
    assert.equal(mesh.runtime.geometry.height, 2);
    assert.equal(mesh.runtime.geometry.radius, 0.5);
    assert.equal(mesh.runtime.geometry.hemisphereSegments, 11);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('Extrusion saves validate effective nested outlines and bevels', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Top');
    const rig = await createScene(db, 'Frame');
    const scene = await createScene(db, 'Tables');
    const place = async (parent, sub) => (await expectSuccess(request('POST', '/api/tree-nodes/' + parent.id, {
      ...ordinaryParent(parent.rootNodeId), subSceneId: sub.id,
    }))).root.id;
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Mesh';
    const table = require('../rendering/table-outline.json');
    const fixtures = require('../rendering/outline-fixtures.json');
    const base = { geometry: { type: 'extrusion', ...table, height: 0.04 } };
    const put = value => request('PUT', url + '/presence', { previous: null, value });
    for (const patch of [{ radius: 1 }, { tolerance: 0 }, { outline: fixtures.crossing },
      { outline: fixtures.unpairedClosure }, { outline: Array(257).fill(table.outline[0]) },
      { bevelSegments: 65 }, { bevelRadius: 0.02 }, { capTop: 1 }]) {
      const invalid = { geometry: { ...base.geometry, ...patch } };
      assert.throws(() => meshSchema.meshProperties.decode(invalid));
      assert.equal((await put(invalid)).status, 422);
    }
    await expectSuccess(put(base));
    const inner = await place(rig, leaf);
    const outer = await place(scene, rig);
    const target = { sceneId: leaf.id, nodeId: leaf.rootNodeId };
    const edit = (previous, value) => request('PUT', '/api/node-modifications', {
      sceneId: scene.id, modifierNodeId: outer, pathId: inner ^ leaf.rootNodeId,
      change: { key: 'Mesh', target, previous, value },
    });
    const local = { geometry: { bevelRadius: 0.005, width: 0.762 } };
    await expectSuccess(edit(null, local));
    const reopen = async () => (await PropertyScene.fromDescriptor(scene)).root.children[0].children[0]
      .sceneObject.components.Mesh;
    const restored = await reopen();
    assert.deepEqual(structuredClone(restored.toDescriptor(true)), local);
    assert.deepEqual(structuredClone(restored.runtime.geometry.outline), table.outline);
    assert.equal((await edit(local, { geometry: { bevelRadius: 0.04 } })).status, 422);
    const conflict = await request('PATCH', url + '/property', {
      path: ['geometry', 'height'], previous: { value: 0.04 }, value: { value: 0.009 },
    });
    assert.equal(conflict.status, 409);
    assert.match((await conflict.body()).message, /bevel/i);
    const changed = { geometry: { outline: fixtures.scallop } };
    await expectSuccess(edit(local, changed));
    assert.deepEqual(structuredClone((await reopen()).runtime.geometry.outline), fixtures.scallop);
    await expectSuccess(edit(changed, null));
    assert.deepEqual(structuredClone((await reopen()).runtime.geometry.outline), table.outline);
  } finally {
    await db.end();
  }
});

test('Sweep validates sections against each inherited outline and rejects incompatible edits', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Rim');
    const frame = await createScene(db, 'Table');
    const room = await createScene(db, 'Room');
    const place = async (parent, child) => (await expectSuccess(request('POST', '/api/tree-nodes/' + parent.id, {
      ...ordinaryParent(parent.rootNodeId), subSceneId: child.id,
    }))).root.id;
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Mesh';
    const base = { type: 'sweep', width: 1, height: 0.1 };
    const section = [{ level: 0, inset: 0, sharp: false }, { level: 1, inset: 0.15, sharp: false }];
    const put = geometry => request('PUT', url + '/presence', { previous: null, value: { geometry } });
    for (const bad of [{ capScaleU: 0 }, { edgeOffsetV: 'bad' }, { section: [] }, { section: [...section, section[1]] }, { section: Array(257).fill(section[0]) },
      { section: [section[0], { ...section[1], extra: 1 }] }, { trimRepeats: 1.5 }, { bevelRadius: 0.1 },
      { section, width: 0.2 }, { outline: require('../rendering/outline-fixtures.json').crossing }]) {
      const geometry = { ...base, ...bad };
      assert.throws(() => meshSchema.meshProperties.decode({ geometry }));
      assert.equal((await put(geometry)).status, 422);
    }
    await expectSuccess(put(base));
    const inner = await place(frame, leaf);
    const outer = await place(room, frame);
    const edit = (previous, value) => request('PUT', '/api/node-modifications', {
      sceneId: room.id, modifierNodeId: outer, pathId: inner ^ leaf.rootNodeId,
      change: { key: 'Mesh', target: { sceneId: leaf.id, nodeId: leaf.rootNodeId }, previous, value },
    });
    assert.equal((await edit(null, { edgeMaterialId: 2147483647 })).status, 409);
    const local = { geometry: { section, trimRepeats: 12, capRotation: 90, edgeOffsetU: 0.5 }, edgeMaterialId: 0 };
    await expectSuccess(edit(null, local));
    const restored = (await PropertyScene.fromDescriptor(room)).root.children[0].children[0].sceneObject.components.Mesh;
    assert.deepEqual(structuredClone(restored.toDescriptor(true)), local);
    assert.equal((await edit(local, { geometry: { section, width: 0.2 } })).status, 422);
    const shrink = () => request('PATCH', url + '/property', {
      path: ['geometry', 'width'], previous: { value: 1 }, value: { value: 0.2 },
    });
    assert.equal((await shrink()).status, 409);
    await expectSuccess(edit(local, null));
    await expectSuccess(shrink());
  } finally {
    await db.end();
  }
});

test('Lathe profile changes validate nested caps on save, transfer, Apply, Revert and replay', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Turned leg');
    const rig = await createScene(db, 'Frame');
    const scene = await createScene(db, 'Lathe pair');
    const place = async (parent, sub) => (await expectSuccess(request('POST', '/api/tree-nodes/' + parent.id, {
      ...ordinaryParent(parent.rootNodeId), subSceneId: sub.id,
    }))).root.id;
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Mesh';
    const base = { geometry: { type: 'lathe', capBottom: false } };
    const profile = [{ radius: 2, height: 0, sharp: false }, { radius: 1, height: 0, sharp: true },
      { radius: 1, height: 3, sharp: false }];
    const stepped = { geometry: { profile } };
    const capped = { geometry: { capBottom: true } };
    await expectSuccess(request('PUT', url + '/presence', { previous: null, value: base }));
    const inner = await place(rig, leaf);
    const target = { sceneId: leaf.id, nodeId: leaf.rootNodeId };
    const middle = { sceneId: rig.id, modifierNodeId: inner, pathId: leaf.rootNodeId };
    const outer = async () => ({ sceneId: scene.id, modifierNodeId: await place(scene, rig),
      pathId: inner ^ leaf.rootNodeId });
    const first = await outer(), second = await outer();
    const put = (where, op) => request('PUT', '/api/node-modifications', { ...where, ...op });
    const edit = (where, previous, value) => put(where, { change: { key: 'Mesh', target, previous, value } });
    const reopen = async () => (await PropertyScene.fromDescriptor(scene)).root.children
      .map(node => node.children[0].sceneObject.components.Mesh);
    await expectSuccess(edit(first, null, capped));
    await expectSuccess(edit(second, null, stepped));
    const [a, b] = await reopen();
    assert.equal(a.runtime.geometry.profile.length, 2);
    assert.equal(a.runtime.geometry.capBottom, true);
    assert.deepEqual(structuredClone(b.toDescriptor(true)), stepped);
    assert.deepEqual(structuredClone(b.runtime.geometry.profile), profile);
    assert.equal(b.runtime.geometry.radialSegments, 32);
    const change = { path: ['geometry', 'profile'], previous: null, value: { value: profile } };
    const conflict = await request('PATCH', url + '/property', change);
    assert.equal(conflict.status, 409);
    assert.match((await conflict.body()).message, /Lathe pair.*overlaps a cap/);
    assert.equal((await request('PATCH', url, { geometry: { ...base.geometry, profile } })).status, 409);
    assert.equal((await edit(middle, null, stepped)).status, 409);
    const key = 'Mesh', propertyPath = 'geometry.profile';
    const apply = () => put(second, { apply: { ...target, key, propertyPath, expected: { previous: stepped } } });
    const transfer = () => put(middle, { source: { ...second, key, propertyPath,
      expected: { target, source: stepped, destination: null } } });
    assert.equal((await apply()).status, 409);
    assert.equal((await transfer()).status, 409);
    assert.deepEqual((await reopen()).map(m => structuredClone(m.toDescriptor(true))), [capped, stepped]);
    await expectSuccess(edit(first, capped, null));
    const moved = await expectSuccess(transfer());
    assert.ok((await reopen()).every(m => !m.hasOverrides && m.runtime.geometry.profile.length === 3));
    await expectSuccess(put(middle, { replayTransfer: { token: moved.transferToken, direction: 'undo' } }));
    const applied = await expectSuccess(apply());
    assert.deepEqual(applied.base, { geometry: { ...base.geometry, profile } });
    const replay = direction => put(second, { replayApply: { token: applied.applyToken, direction } });
    await expectSuccess(replay('undo'));
    await expectSuccess(edit(first, null, capped));
    assert.equal((await replay('redo')).status, 409);
    await expectSuccess(edit(first, capped, null));
    await expectSuccess(replay('redo'));
    assert.ok((await reopen()).every(m => !m.hasOverrides && m.runtime.geometry.profile.length === 3));
    const shield = { geometry: { capBottom: true, profile: lathe.defaultLatheDefinition.profile } };
    await expectSuccess(edit(first, null, shield));
    assert.equal((await put(first, { remove: { key, propertyPath } })).status, 422);
    await expectSuccess(put(first, { remove: { key, propertyPath: 'geometry.capBottom' } }));
    await expectSuccess(put(first, { remove: { key, propertyPath } }));
    assert.equal((await reopen())[0].runtime.geometry.profile.length, 3);

    // Simulate legacy invalid data. A shadow-only edit must preserve the
    // independently deserialized profile while a geometry edit must repair it.
    await expectSuccess(edit(first, null, stepped));
    await db.query('update components set props = $1 where scene_object_id = $2 and type = $3',
      [JSON.stringify({ geometry: { type: 'lathe' } }), leaf.objectId, 'Mesh']);
    const unrelated = { ...stepped, castShadows: false };
    await expectSuccess(edit(first, stepped, unrelated));
    assert.equal((await edit(first, unrelated, { geometry: { profile, radialSegments: 16 } })).status, 422);
    await expectSuccess(edit(first, unrelated, { castShadows: false }));
    assert.equal((await reopen())[0].runtime.geometry.profile.length, 2);
  } finally {
    await db.end();
  }
});

test('Mesh prefab validation merges nested geometry and permits conflict repair and guarded apply', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Mesh leaf');
    const rig = await createScene(db, 'Mesh rig');
    const scene = await createScene(db, 'Mesh world');
    const place = async (parent, sub) => (await expectSuccess(request('POST', '/api/tree-nodes/' + parent.id, {
      ...ordinaryParent(parent.rootNodeId), subSceneId: sub.id,
    }))).root.id;
    const inner = await place(rig, leaf);
    const outer = await place(scene, rig);
    const target = { sceneId: leaf.id, nodeId: leaf.rootNodeId };
    const address = { sceneId: rig.id, modifierNodeId: inner, pathId: leaf.rootNodeId };
    const nested = { sceneId: scene.id, modifierNodeId: outer, pathId: inner ^ leaf.rootNodeId };
    const put = (where, op) => request('PUT', '/api/node-modifications', { ...where, ...op });
    const edit = (where, previous, value) => put(where, { change: { key: 'Mesh', target, previous, value } });
    const wide = { geometry: { width: 1000 } };
    assert.equal((await edit(address, null, wide)).status, 422);
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Mesh';
    const original = { geometry: { height: 0.3, bevelSegments: 64 } };
    await expectSuccess(request('PUT', url + '/presence', { previous: null, value: original }));
    await expectSuccess(edit(address, null, wide));
    const small = { geometry: { bevelRadius: 0.001 } };
    assert.equal((await edit(nested, null, small)).status, 422);
    assert.equal((await put(nested, { modifications: { Mesh: small } })).status, 422);
    assert.equal((await edit(nested, null, { materialId: 2147483647 })).status, 409);
    assert.equal((await edit(nested, null, { geometry: { extra: 2 } })).status, 422);
    const local = { geometry: { bevelRadius: 0.001, bevelSegments: 3 }, materialId: 0 };
    await expectSuccess(edit(nested, null, local));
    const reopen = async () => (await PropertyScene.fromDescriptor(scene)).root.children[0].children[0]
      .sceneObject.components.Mesh;
    const props = await reopen();
    assert.equal(props.runtime.geometry.width, 1000);
    assert.equal(props.runtime.geometry.height, 0.3);
    assert.deepEqual(structuredClone(props.toDescriptor(true)), local);
    const wider = { geometry: { width: 10000 } };
    await expectSuccess(edit(address, wide, wider));
    const repairScene = await PropertyScene.fromDescriptor(scene);
    const panel = repairScene.root.children[0].children[0];
    const conflict = panel.sceneObject.components.Mesh;
    const { meshFields } = inspectorModules()['./Fields/ComponentFields'];
    const repair = repairScene.beginPropertyEdit(panel, meshFields.bevelRadius.target(conflict, panel));
    assert.ok(repair.preview(0.2));
    assert.equal(conflict.runtime.geometry.bevelRadius, 0.15);
    repair.cancel();
    assert.match(conflict.geometryError, /precision/);
    assert.equal(conflict.runtime.geometry.bevelRadius, 0);
    assert.deepEqual(structuredClone(conflict.toDescriptor(true)), local);
    const corrected = { geometry: { ...local.geometry, bevelRadius: 0.2 }, materialId: 0 };
    await expectSuccess(edit(nested, local, corrected));
    assert.equal((await reopen()).runtime.geometry.bevelRadius, 0.15);
    const applied = await expectSuccess(put(nested, {
      apply: { ...target, key: 'Mesh', propertyPath: 'geometry.bevelRadius', expected: { previous: corrected } },
    }));
    assert.deepEqual(applied.base, { geometry: { ...original.geometry, bevelRadius: 0.2 } });
    assert.deepEqual(applied.modifications.Mesh, { geometry: { bevelSegments: 3 }, materialId: 0 });
    for (const direction of ['undo', 'redo', 'undo']) {
      await expectSuccess(put(nested, { replayApply: { token: applied.applyToken, direction } }));
      assert.equal((await reopen()).geometry.bevelRadius.override, direction === 'undo');
    }
    const transfer = await expectSuccess(put(address, { source: {
      ...nested, key: 'Mesh', propertyPath: 'geometry.bevelRadius',
      expected: { target, source: corrected, destination: wider },
    } }));
    assert.equal((await reopen()).geometry.bevelRadius.override, false);
    await expectSuccess(put(address, { replayTransfer: { token: transfer.transferToken, direction: 'undo' } }));
    assert.deepEqual(structuredClone((await reopen()).toDescriptor(true)), corrected);
    await expectSuccess(put(nested, { remove: { key: 'Mesh', propertyPath: 'geometry.bevelRadius' } }));
    assert.equal((await reopen()).runtime.geometry.bevelRadius, 0);
  } finally {
    await db.end();
  }
});

test('Cube definitions distinguish inheritance, Default lit and assigned materials', () => {
  const cube = componentDefinitions.createPropertyRegistry().find('Cube');
  assert.ok(cube.entries.every(entry => entry.scriptReadable && entry.scriptWritable));
  assert.equal(cube.decode().castShadows, true);
  for (const patch of [{}, { materialId: 0, castShadows: false }, { materialId: 17 }]) {
    assert.deepEqual(JSON.parse(JSON.stringify(cube.encodeOverrides(cube.decodeOverrides(patch)))), patch);
  }
  for (const materialId of [-1, null, 1.1, '4', 2147483648]) {
    assert.throws(() => cube.decode({ materialId }), /Cube.materialId/);
  }
  assert.throws(() => componentDefinitions.playerProperties.decode({ autoplay: 0 }));
});

function cubeControls(sceneNode) {
  const materials = [];
  const inspector = load('src/Inspector/Cube.tsx', {
    ...inspectorModules(),
    '../Renderer/Materials/MaterialManager': { materialManager: { getRenderError() {} } },
    '../State/store': { useStores: () => ({ project: { getAllItemsOfType: () => materials } }) },
    '../Project/Types/types': { ProjectItemType: { Material: 'Material' } },
  }).default;
  const controls = () => inspectorElements(inspector({ sceneNode, props: sceneNode.sceneObject.components.Cube }));
  const change = (type, target) => controls().find(element => element.type === type).props.onChange({ target });
  return {
    material(value) {
      if (value) materials.push({ itemId: Number(value), name: 'Material' });
      change('select', { value });
    },
    shadows: checked => change('input', { checked }),
    overrides: () => controls().filter(el => el.type === 'property-label' && el.props.property.override)
      .map(el => el.props.propertyPath),
  };
}

test('Cube Inspector edits, playback and prefab history preserve independent live and stored settings', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Cube placements');
    const prefab = await createScene(db, 'Block');
    const { rows: [{ id }] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Block material', 1, '[]') returning id",
    );
    await db.query("insert into components(scene_object_id, type, props) values ($1, 'Cube', $2)",
      [prefab.objectId, JSON.stringify({ materialId: id })]);
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, other] = scene.root.children;
    const controls = cubeControls(first);
    const a = first.cubeRuntime;
    const b = other.cubeRuntime;
    assert.notEqual(a, b);
    assert.equal(mobx.isObservable(a), false);
    assert.deepEqual([a.materialId, b.materialId], [id, id]);
    const read = async () => (await db.query(
      'select scene_object from node_modifications where scene_id = $1 and node_id = $2',
      [main.id, first.actualNodeId],
    )).rows[0]?.scene_object ?? {};
    controls.material('');
    controls.shadows(false);
    await scene.pendingSaves;
    assert.deepEqual(controls.overrides(), ['materialId', 'castShadows']);
    assert.deepEqual(await read(), { Cube: { materialId: 0, castShadows: false } });
    assert.deepEqual([a.materialId, a.castShadows, b.materialId, b.castShadows], [undefined, false, id, true]);
    const reopened = await PropertyScene.fromDescriptor(main);
    const restored = reopened.root.children.find(n => n.actualNodeId === first.actualNodeId);
    assert.deepEqual(cubeControls(restored).overrides(), ['materialId', 'castShadows']);
    assert.equal(restored.sceneObject.components.Cube.materialId.get(), 0);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(controls.overrides(), ['materialId']);
    assert.equal(a.castShadows, true);

    const before = JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
    const enqueue = scene.saves.enqueue;
    let writes = 0;
    scene.saves.enqueue = (...args) => { writes++; return enqueue.apply(scene.saves, args); };
    const playback = new playbackModule.default(scene.root, {});
    a.materialId = id;
    playback.play();
    assert.equal(a.materialId, undefined);
    a.castShadows = false;
    a.materialId = id;
    playback.pause();
    playback.play();
    assert.deepEqual([a.materialId, a.castShadows, b.castShadows], [id, false, true]);
    assert.equal(first.sceneObject.components.Cube.materialId.get(), 0);
    assert.equal(first.sceneObject.components.Cube.castShadows.get(), true);
    playback.stop();
    assert.deepEqual([a.materialId, a.castShadows], [undefined, true]);
    await scene.pendingSaves;
    scene.saves.enqueue = enqueue;
    assert.equal(writes, 0);
    assert.equal(JSON.stringify([scene.sceneUndo, scene.sceneRedo]), before);
    assert.deepEqual(await read(), { Cube: { materialId: 0 } });
    await scene.stepSceneHistory('redo');
    assert.equal(a.castShadows, false);

    async function menu(label) {
      scene.getApplyTargets(first, 'Cube', 'materialId').find(item => item.label === label).action();
      await scene.pendingSaves;
      await delay(0);
    }
    await menu('Apply to Block');
    assert.equal(b.materialId, undefined);
    assert.deepEqual(controls.overrides(), ['castShadows']);
    await scene.stepSceneHistory('undo');
    assert.equal(b.materialId, id);
    assert.equal(a.materialId, undefined);
    await menu('Revert Override');
    assert.equal(a.materialId, id);
    assert.deepEqual(await read(), { Cube: { castShadows: false } });
    assert.equal(a.castShadows, false);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('failed tree expansion and final disposal release cube leases, cached navigation retains them', async t => {
  const release = t.mock.fn();
  const acquire = t.mock.method(cubeGeometry, 'acquireCube', () => ({ batch: { mesh: 'cube mesh' }, release }));
  const scene = new PropertyScene(1);
  scene.processNodeResponse({
    nodes: [
      { sceneId: 1, id: 1, sceneObjectId: 1, children: [2] },
      { sceneId: 1, id: 2, sceneObjectId: 2 },
    ],
    objects: [{ id: 1, name: 'Root', components: ['Transform', 'Cube'] }],
    components: [
      { sceneObjectId: 1, type: 'Transform', props: {} },
      { sceneObjectId: 1, type: 'Cube', props: {} },
    ],
  });
  await assert.rejects(scene.createTree(1, 1), /object entry not found/);
  assert.equal(acquire.mock.callCount(), 1);
  assert.equal(release.mock.callCount(), 1);
  scene.getNode(1, 1).children = [];
  await scene.pushTree(1, 1);
  assert.ok(scene.root.cubeDrawable);
  scene.removeScene();
  assert.equal(acquire.mock.callCount(), 2);
  assert.equal(release.mock.callCount(), 1);
  scene.dispose();
  scene.dispose();
  assert.equal(release.mock.callCount(), 2);
});

test('Cube ignores stale material loads and uses the latest shadows and animated pose', async t => {
  const requests = [];
  t.mock.method(cubeDrawables, 'create', (_, material) => new Promise((resolve, reject) => {
    requests.push({ material, resolve, reject });
  }));
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Cube' }, new Map([
    ['Transform', {}], ['Cube', { materialId: 1 }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const live = node.cubeRuntime;
  const flush = () => new Promise(setImmediate);
  await flush();
  live.materialId = 2;
  live.materialId = 2;
  live.castShadows = false;
  const pose = { cubeEnabled: [0], [cubeTint]: [0, 1, 0, 1] };
  node.setPositionPreview({ position: [0, 0, 0], components: pose });
  await flush();
  assert.deepEqual(requests.map(r => r.material), [1, 2]);
  const current = {};
  requests[1].resolve(current);
  await flush();
  requests[0].resolve({});
  await flush();
  assert.deepEqual([...node.renderNode.components], [current]);
  assert.equal(current.enabled, false);
  assert.equal(current.materialRuntime.pose, pose);
  assert.equal(current.castShadows, false);
  live.castShadows = true;
  assert.equal(current.castShadows, true);
  assert.throws(() => { live.materialId = -1; }, RangeError);
  assert.equal(live.materialId, 2);
  live.materialId = 0;
  live.materialId = undefined;
  await flush();
  assert.equal(requests.length, 3);
  object.removeComponent('Cube');
  node.syncRenderComponent('Cube');
  requests[2].reject(new Error('Obsolete material'));
  await flush();
  assert.equal(node.renderNode.components.size, 0);
  assert.equal(node.scene.treeError, undefined);
  assert.equal(node.cubeRuntime, undefined);
});

test('material animation binds the live Cube shader and refreshes unkeyed channels', async () => {
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Tint' }, new Map([
    ['Transform', {}], ['Cube', { materialId: 1 }],
    ['AnimationPlayer', { autoplay: 1 }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const target = { component: 'Cube', property: cubeTint, nodeId: null, instancePath: [] };
  const w = [{ time: 0, value: 0.5, interpolation: 'linear' }];
  const clip = { duration: 2, tracks: [{ target, channels: { w } }] };
  const playback = new playbackModule.default(node, { find: () => ({ clip }) });
  playback.seek(0);
  const frame = () => playback.frame(1000, { updateTransforms() {}, particleSystems: new Set() }, async () => {});
  assert.deepEqual([...node.positionPreview.components[cubeTint]], [1, 0, 0, 0.5]);
  node.cubeRuntime.materialId = 2;
  await frame();
  assert.deepEqual([...node.positionPreview.components[cubeTint]], [2, 0, 0, 0.5]);
  node.cubeRuntime.materialId = 3;
  await frame();
  assert.equal(node.positionPreview, undefined);
  assert.match(playback.warning, /missing/);
  node.cubeRuntime.materialId = 1;
  await frame();
  assert.equal(playback.warning, '');
  assert.deepEqual([...node.positionPreview.components[cubeTint]], [1, 0, 0, 0.5]);
  playback.stop();
});

test('created cubes persist and return with the same node after undo and redo', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const descriptor = await createScene(db, 'Cube scene');
    const scene = await PropertyScene.fromDescriptor(descriptor);
    const node = await scene.addChild({ type: 'Cube', props: { toDescriptor: () => ({}) } }, 'Cube', scene.root);
    async function verify(parent) {
      const cube = parent.children[0];
      assert.equal(cube.id, node.id);
      assert.equal(cube.sceneObject.components.Cube.castShadows.get(), true);
      await new Promise(setImmediate);
      assert.deepEqual([...cube.renderNode.components][0]?.mesh.bounds.max, [0.5, 0.5, 0.5]);
    }

    await verify(scene.root);
    assert.equal(scene.undoSceneLabel, 'Undo Create Cube');
    await scene.stepSceneHistory('undo');
    assert.equal(scene.root.children.length, 0);
    await scene.stepSceneHistory('redo');
    assert.equal(scene.saveErrors.size, 0);
    await verify(scene.root);
    const reopened = await PropertyScene.fromDescriptor(descriptor);
    await verify(reopened.root);

    const live = scene.root.children[0];
    const controls = cubeControls(live);
    controls.shadows(false);
    await scene.pendingSaves;
    assert.equal([...live.renderNode.components][0].castShadows, false);
    assert.equal((await PropertyScene.fromDescriptor(descriptor)).root.children[0].sceneObject.components.Cube.castShadows.get(), false);
    await scene.stepSceneHistory('undo');
    assert.equal([...live.renderNode.components][0].castShadows, true);
    await scene.stepSceneHistory('redo');
    assert.equal([...live.renderNode.components][0].castShadows, false);
    const { rows: [{ id: materialId }] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Cube material', 1, '[]') returning id",
    );
    controls.material(String(materialId));
    await scene.pendingSaves;
    const material = async () => (await PropertyScene.fromDescriptor(descriptor)).root.children[0]
      .sceneObject.components.Cube.materialId.get();
    assert.equal(await material(), materialId);
    await scene.stepSceneHistory('undo');
    assert.equal(await material(), undefined);
    await scene.stepSceneHistory('redo');
    assert.equal(await material(), materialId);
    assert.equal([...live.renderNode.components][0].material, materialId);
    live.cubeRuntime.castShadows = true;
    controls.material('');
    await scene.pendingSaves;
    assert.equal(await material(), undefined);
    assert.equal(live.cubeRuntime.materialId, undefined);
    assert.equal(live.cubeRuntime.castShadows, true);
    assert.equal(live.sceneObject.components.Cube.castShadows.get(), false);
    await scene.stepSceneHistory('undo');
    assert.equal(live.cubeRuntime.materialId, materialId);
    assert.equal(live.cubeRuntime.castShadows, true);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('a dragged position saves as one edit after release and can be cancelled', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const descriptor = await createScene(db, 'Light drag');
    const scene = await Scene.fromDescriptor(descriptor);
    const light = await scene.addChild({ type: 'Light', props: { toDescriptor: () => ({}) } }, 'Light', scene.root);
    const saved = async () => (await db.query(
      "select props from components where scene_object_id = $1 and type = 'Transform'", [light.sceneObject.id],
    )).rows[0].props.translate;
    const live = () => Array.from(light.sceneObject.components.Transform.translate.get());

    scene.setTransformPosition(light, [1, 2, 3]);
    // A late Inspector blur must not commit a viewport drag.
    scene.finishTransformAxis(light, 'translate', 0);
    await delay(300);
    assert.deepEqual(await saved(), [0, 0, 0]);
    assert.deepEqual(live(), [1, 2, 3]);
    scene.setTransformPosition(light, [2, 3, 4]);
    scene.finishTransformPosition(light);
    await scene.pendingSaves;
    assert.deepEqual(await saved(), [2, 3, 4]);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(await saved(), [0, 0, 0]);
    assert.deepEqual(live(), [0, 0, 0]);
    await scene.stepSceneHistory('redo');
    assert.deepEqual(await saved(), [2, 3, 4]);
    scene.setTransformPosition(light, [5, 6, 7]);
    scene.finishTransformPosition(light, [2, 3, 4]);
    await scene.pendingSaves;
    assert.deepEqual(live(), [2, 3, 4]);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(await saved(), [0, 0, 0]);
    assert.equal(scene.saveErrors.size, 0);

    const initialRotation = Array.from(light.sceneObject.components.Transform.rotate.get());
    const rotation = () => Array.from(light.sceneObject.components.Transform.rotate.get());
    const readRotation = async () => (await db.query(
      "select props from components where scene_object_id = $1 and type = 'Transform'", [light.sceneObject.id],
    )).rows[0].props.rotate;
    scene.setTransformRotation(light, [0.1, 0.2, 0.3]);
    scene.finishTransformAxis(light, 'rotate', 1);
    await delay(300);
    assert.deepEqual(await readRotation(), initialRotation);
    scene.setTransformRotation(light, [0.4, 0.5, 0.6]);
    scene.finishTransformRotation(light);
    await scene.pendingSaves;
    assert.deepEqual(await readRotation(), [0.4, 0.5, 0.6]);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(rotation(), initialRotation);
    await scene.stepSceneHistory('redo');
    assert.deepEqual(rotation(), [0.4, 0.5, 0.6]);
    scene.setTransformRotation(light, [0.9, 1, 1.1]);
    scene.finishTransformRotation(light, [0.4, 0.5, 0.6]);
    await scene.pendingSaves;
    assert.deepEqual(rotation(), [0.4, 0.5, 0.6]);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(rotation(), initialRotation);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    await db.end();
  }
});

test('static placements follow hierarchy changes, runtime poses and authored restores', async t => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  t.after(() => db.end());
  const main = await createScene(db, 'Static room');
  const prefab = await createScene(db, 'Static wall');
  for (const object of [main, prefab]) {
    await db.query("insert into components(scene_object_id,type,props) values ($1,'Transform','{}')", [object.objectId]);
  }
  const scene = await PropertyScene.fromDescriptor(main);
  const root = scene.root;
  await scene.instantiatePrefab(prefab.id, root);
  await scene.instantiatePrefab(prefab.id, root);
  const [wall, copy] = root.children;
  const set = (node, value) => scene.setComponentProperty(node, {
    componentType: 'Transform', path: ['static'], grouping: 'discrete', defaultValue: false,
    field: {
      get: () => node.sceneObject.components.Transform.static.get(),
      replace: (fixed, override) => node.sceneObject.updateComponent('Transform', { static: fixed }, override),
    },
  }, value);
  assert.equal(root.transformRuntime.isStatic, false);
  set(wall, true);
  await scene.pendingSaves;
  assert.equal(wall.sceneObject.components.Transform.static.override, true);
  assert.equal(wall.renderNode.isStatic, true);
  set(root, true);
  await scene.pendingSaves;
  assert.equal(wall.renderNode.isStatic, true);
  assert.equal(copy.renderNode.isStatic, false);
  await scene.stepSceneHistory('undo');
  assert.equal(root.renderNode.isStatic, false);
  assert.equal(wall.renderNode.isStatic, true);
  await scene.stepSceneHistory('redo');
  const reopened = await PropertyScene.fromDescriptor(main);
  assert.deepEqual(reopened.root.children.map(n => n.transformRuntime.isStatic), [true, false]);
  const saves = t.mock.method(scene.saves, 'enqueue');
  const player = new playbackModule.default(root, {});
  player.play();
  const live = root.transformRuntime;
  live.setPosition(...live.position);
  live.setScale(...live.scale);
  live.setRotation(...live.rotation);
  assert.equal(wall.renderNode.isStatic, true);
  live.translateBy(1, 0, 0);
  assert.equal(wall.renderNode.isStatic, false);
  live.translateBy(-1, 0, 0);
  player.pause();
  player.play();
  assert.equal(wall.renderNode.isStatic, false);
  player.stop();
  assert.equal(wall.renderNode.isStatic, true);
  for (const move of ['setScale', 'setRotation', 'setPosition']) {
    live[move](2, 1, 1);
    assert.equal(wall.transformRuntime.isStatic, false);
    root.resetRuntime();
    assert.equal(wall.transformRuntime.isStatic, true);
  }
  root.setPositionPreview({ position: [0, 0, 0], positionMask: 0, components: { enabled: [1] } });
  assert.equal(wall.renderNode.isStatic, true);
  root.setPositionPreview({ position: [0, 0, 0], positionMask: 0, rotation: [0, 0, 0], rotationMask: 1 });
  assert.equal(wall.renderNode.isStatic, false);
  root.setPositionPreview();
  const pose = root.beginPosePreview();
  assert.equal(wall.renderNode.isStatic, false);
  live.setPosition(2, 0, 0);
  pose.release();
  assert.equal(wall.renderNode.isStatic, false);
  root.resetRuntime();
  copy.addNode(wall);
  assert.equal(wall.renderNode.isStatic, true);
  copy.transformRuntime.translateBy(1, 0, 0);
  assert.equal(wall.renderNode.isStatic, false);
  root.addNode(wall);
  assert.equal(wall.renderNode.isStatic, true);
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(root.sceneObject.components.Transform.static.get(), true);
});

test('Transform runtime is isolated across placements, field propagation, playback and history', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Live transforms');
    const prefab = await createScene(db, 'Marker');
    await db.query("insert into components(scene_object_id,type,props) values ($1,'Transform',$2)",
      [prefab.objectId, JSON.stringify({ translate: [1, 2, 3] })]);
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, second] = scene.root.children;
    const a = first.transformRuntime;
    const b = second.transformRuntime;
    assert.notEqual(a, b);
    assert.equal(mobx.isObservable(a), false);
    const header = load('src/Inspector/Header.tsx', {
      ...inspectorModules(),
      '../AnimationEditor/AnimationDock': { useTransformPreview: () => undefined },
    }).default;
    const controls = () => inspectorElements(header({ sceneNode: first, header: first.sceneObject }));
    const setEnabled = checked => controls().find(el => el.type === 'input').props.onChange({ target: { checked } });
    const enabledLabel = () => controls().find(el => el.type === 'property-label' && el.props.propertyPath === 'enabled');
    const read = async () => (await db.query(
      'select scene_object from node_modifications where scene_id = $1 and node_id = $2',
      [main.id, first.actualNodeId],
    )).rows[0]?.scene_object ?? {};
    scene.setTransformAxis(first, 'translate', 0, 6);
    setEnabled(false);
    await scene.pendingSaves;
    assert.deepEqual(await read(), { Transform: { translate: [6, 2, 3], enabled: false } });
    assert.ok(enabledLabel());
    assert.equal(enabledLabel().props.property.override, true);
    assert.deepEqual([a.active, b.active], [false, true]);
    await scene.stepSceneHistory('undo');
    assert.equal(a.active, true);
    assert.equal(enabledLabel().props.property.override, false);
    const history = () => JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
    const before = history();
    const saved = await read();
    let writes = 0;
    const enqueue = scene.saves.enqueue;
    scene.saves.enqueue = (...args) => { writes++; return enqueue.apply(scene.saves, args); };
    const player = new playbackModule.default(scene.root, {});
    a.translateBy(4, 0, 0);
    player.play();
    assert.deepEqual([...a.position], [6, 2, 3]);
    a.setPosition(8, 9, 10);
    a.setRotation(0, Math.PI, 0);
    a.setScale(0, 1, 2);
    a.enabled = false;
    player.pause();
    player.play();
    assert.equal(a.worldMatrix[12], 8);
    assert.equal(a.worldInverse, undefined);
    assert.equal(first.active, false);
    assert.deepEqual([...b.position], [1, 2, 3]);
    assert.equal(b.active, true);
    assert.deepEqual([...first.sceneObject.components.Transform.translate.get()], [6, 2, 3]);
    player.stop();
    assert.equal(a.active, true);
    assert.equal(a.worldInverse[12], -6);
    assert.deepEqual([...a.rotation], [0, 0, 0]);
    assert.deepEqual([...a.scale], [1, 1, 1]);
    await scene.pendingSaves;
    scene.saves.enqueue = enqueue;
    assert.equal(writes, 0);
    assert.equal(history(), before);
    assert.deepEqual(await read(), saved);
    await scene.stepSceneHistory('redo');
    assert.equal(a.active, false);
    b.setScale(2, 3, 4);
    scene.getApplyTargets(first, 'Transform', 'translate')[0].action();
    await scene.pendingSaves;
    await delay(0);
    assert.deepEqual([...b.position], [6, 2, 3]);
    assert.deepEqual([...b.scale], [2, 3, 4]);
    assert.deepEqual(await read(), { Transform: { enabled: false } });
    await scene.revertOverride(first, first.modifierNode, 'Transform', 'enabled');
    assert.equal(a.active, true);
    assert.deepEqual(await read(), {});
    const reopened = await PropertyScene.fromDescriptor(main);
    for (const child of reopened.root.children) {
      assert.deepEqual([...child.transformRuntime.position], [6, 2, 3]);
      assert.deepEqual([...child.transformRuntime.scale], [1, 1, 1]);
      assert.equal(child.active, true);
    }
  } finally {
    await db.end();
  }
});

test('node activation is inherited, persisted and replayable, including prefab overrides', { timeout: 30_000 }, async () => {
  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const main = await createScene(db, 'Activation');
    const scene = await Scene.fromDescriptor(main);
    const parent = await scene.addChild(undefined, 'Parent', scene.root);
    const cube = await scene.addChild({ type: 'Cube', props: { toDescriptor: () => ({}) } }, 'Cube', parent);
    const light = await scene.addChild({ type: 'Light', props: { toDescriptor: () => ({}) } }, 'Light', parent);
    const setEnabled = (node, value) => scene.setComponentProperty(node, {
      componentType: 'Transform', path: ['enabled'], grouping: 'discrete', defaultValue: true,
      field: {
        get: () => node.enabledProperty.get(),
        replace: (enabled, override) => node.sceneObject.updateComponent('Transform', { enabled }, override),
      },
    }, value);
    function check([p, c, l], active) {
      assert.deepEqual([p.active, c.active, l.active], active);
      assert.deepEqual([p.renderNode.active, c.renderNode.active, l.renderNode.active], active);
    }
    const nodes = [parent, cube, light];
    check(nodes, [true, true, true]);
    setEnabled(light, false);
    setEnabled(parent, false);
    await scene.pendingSaves;
    check(nodes, [false, false, false]);
    assert.equal(cube.enabledProperty.get(), true);
    const reopened = await Scene.fromDescriptor(main);
    const reopenedParent = reopened.root.children[0];
    check([reopenedParent, ...reopenedParent.children], [false, false, false]);
    await scene.stepSceneHistory('undo');
    check(nodes, [true, true, false]);
    await scene.stepSceneHistory('redo');
    check(nodes, [false, false, false]);

    const prefab = await createScene(db, 'Prefab');
    await db.query("insert into components (scene_object_id, type, props) values ($1, 'Transform', '{}')", [prefab.objectId]);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const instance = scene.root.children.find((node) => node.sceneId === prefab.id);
    setEnabled(instance, false);
    await scene.pendingSaves;
    assert.equal(instance.active, false);
    await scene.stepSceneHistory('undo');
    assert.equal(instance.active, true);
    await scene.stepSceneHistory('redo');
    assert.equal(instance.active, false);
    assert.equal(scene.saveErrors.size, 0);

    // A newer Enabled edit must survive rollback of the rejected axis.
    const failure = delayFailure(scene, 'persistOverrideEdit');
    scene.setTransformAxis(instance, 'translate', 0, 9);
    scene.finishTransformAxis(instance, 'translate', 0);
    await failure.ready;
    setEnabled(instance, true);
    failure.reject();
    await scene.pendingSaves;
    assert.match(scene.saveErrors.get('transform-edit'), /Rejected mixed write/);
    assert.equal(instance.active, true);
    assert.equal(instance.sceneObject.components.Transform.translate.get()[0], 0);
    const loaded = await Scene.fromDescriptor(main);
    const saved = loaded.root.children.find(node => node.sceneId === prefab.id);
    assert.equal(saved.active, true);
    assert.equal(saved.sceneObject.components.Transform.translate.override, false);
    await scene.stepSceneHistory('undo');
    assert.equal(instance.active, false);
  } finally {
    await db.end();
  }
});

test('point shadow slots default to two and persist independently per project', async () => {
  const first = await expectSuccess(request('POST', '/api/projects'));
  const second = await expectSuccess(request('POST', '/api/projects'));
  const firstPath = `/api/projects/${first.id}`;
  const secondPath = `/api/projects/${second.id}`;

  assert.equal((await expectSuccess(request('GET', firstPath))).pointShadowSlots, 2);
  assert.equal((await request('PATCH', firstPath, { pointShadowSlots: 4 })).status, 204);
  assert.equal((await expectSuccess(request('GET', firstPath))).pointShadowSlots, 4);
  assert.equal((await expectSuccess(request('GET', secondPath))).pointShadowSlots, 2);

  assert.equal((await request('PATCH', firstPath, { pointShadowSlots: 3 })).status, 400);
  assert.equal((await expectSuccess(request('GET', firstPath))).pointShadowSlots, 4);
});

test('player fields use shared property reactions, sparse overrides and plain descriptors', () => {

  const machine = { enabled: false, entry: 'idle', states: [{ id: 'idle', clipId: 7 }],
    parameters: [], transitions: [], layers: [] };
  const descriptor = { autoplay: 7, speed: 1, machine };
  const player = new AnimationPlayer(descriptor);
  assert.ok(player.speed instanceof properties.PSNumber);
  for (const field of [player.autoplay, player.machine]) {
    assert.ok(field instanceof properties.Property);
  }
  const changes = [];
  player.speed.onChange = () => changes.push(player.speed.get());
  player.speed.set(1.5);
  assert.deepEqual(changes, [1.5]);
  player.replace(descriptor);
  const graph = player.machine.get();
  player.applyModifications({ speed: 2 }, false);
  player.applyModifications({ speed: 3, autoplay: null }, true);
  assert.equal(player.speed.override, true);
  assert.equal(player.autoplay.override, true);
  assert.equal(player.machine.get(), graph);
  assert.deepEqual(structuredClone(player.toDescriptor(true)), { speed: 3, autoplay: null });
  player.speed.replaceOverride(4);
  player.speed.replaceOverride(2);
  assert.equal(player.speed.override, true);
  assert.deepEqual(structuredClone(player.toDescriptor(true)), { speed: 2, autoplay: null });
  player.speed.replaceOverride();
  assert.equal(player.speed.override, false);
  assert.equal(player.hasOverrides, true);
  player.autoplay.replaceOverride();
  assert.equal(player.autoplay.get(), 7);
  assert.equal(player.hasOverrides, false);
  assert.equal(player.toDescriptor(true), undefined);
  assert.deepEqual(changes, [1.5], 'loading and restoring settings should not re-save them');
  player.previewClipId = -2;
  const snapshot = player.toDescriptor(false);
  assert.deepEqual(structuredClone(snapshot), { ...descriptor, speed: 2 });

  snapshot.machine.states[0].id = 'Changed';

  assert.equal(player.machine.get().states[0].id, 'idle');

  player.machine.replace(undefined);
  assert.equal(Object.hasOwn(player.toDescriptor(false), 'machine'), false);
});

test('animation player presence persists but preview transforms stay on a single expanded instance', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const prefab = await createScene(db, 'Animated cube');
    const definition = await Scene.fromDescriptor(prefab);
    const cube = await definition.addChild({ type: 'Cube', props: { toDescriptor: () => ({}) } }, 'Cube', definition.root);
    const props = new AnimationPlayer().toDescriptor(false);
    await definition.setComponentPresence(cube, 'AnimationPlayer', props);
    assert.equal(definition.undoSceneLabel, 'Undo Add Animation Player');
    const firstHandle = cube.animationPlayerRuntime;
    assert.equal(firstHandle.speed, 1);
    firstHandle.speed = 4;
    await definition.stepSceneHistory('undo');
    assert.equal(cube.sceneObject.components.AnimationPlayer, undefined);
    assert.equal(cube.animationPlayerRuntime, undefined);
    await definition.stepSceneHistory('redo');
    assert.ok(cube.sceneObject.components.AnimationPlayer);
    assert.notEqual(cube.animationPlayerRuntime, firstHandle);
    assert.equal(cube.animationPlayerRuntime.speed, 1);
    const main = await createScene(db, 'Preview');
    const scene = await Scene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, second] = scene.root.children.map(instance => instance.children[0]);
    const player = first.sceneObject.components.AnimationPlayer;
    assert.ok(player);
    player.previewClipId = -2;
    assert.equal(second.sceneObject.components.AnimationPlayer.previewClipId, undefined);
    assert.equal(player.toDescriptor(true), undefined);
    const label = scene.undoSceneLabel;
    const saved = async () => (await db.query(
      'select type, props from components where scene_object_id = $1 order by type', [cube.sceneObject.id],
    )).rows;
    const before = await saved();
    const original = [...first.renderNode.translate];
    const angles = [...first.renderNode.angles];
    const scale = [...first.renderNode.scale];
    first.setPositionPreview({ position: [4, 5, 6], rotation: [0, 4 * Math.PI, 0], scale: [1, 2, 3] });
    first.transformChanged();
    assert.deepEqual([...first.renderNode.translate], [4, 5, 6]);
    assert.deepEqual([...first.sceneObject.components.Transform.translate.get()], original);
    assert.deepEqual([...second.renderNode.translate], original);
    assert.deepEqual([...first.renderNode.angles], [0, 4 * Math.PI, 0]);
    assert.deepEqual([...first.renderNode.scale], [1, 2, 3]);
    assert.deepEqual([...second.renderNode.angles], angles);
    assert.deepEqual([...second.renderNode.scale], scale);
    assert.deepEqual([...first.sceneObject.components.Transform.rotate.get()], angles);
    assert.deepEqual([...first.sceneObject.components.Transform.scale.get()], scale);
    first.setPositionPreview();
    assert.deepEqual([...first.renderNode.angles], angles);
    assert.deepEqual([...first.renderNode.scale], scale);
    assert.deepEqual([...first.renderNode.translate], original);
    await scene.pendingSaves;
    assert.equal(scene.undoSceneLabel, label);
    assert.deepEqual(await saved(), before);
    assert.equal((await db.query('select * from node_modifications where scene_id = $1', [main.id])).rowCount, 0);
    await definition.setComponentPresence(cube, 'AnimationPlayer', null);
    assert.equal(cube.sceneObject.components.AnimationPlayer, undefined);
    assert.equal(cube.animationPlayerRuntime, undefined);
    await definition.stepSceneHistory('undo');
    assert.ok((await Scene.fromDescriptor(prefab)).root.children[0].sceneObject.components.AnimationPlayer);
  } finally {
    await db.end();
  }
});

const delivered = [];
const clipModule = load('src/Animation/Clip.ts', {
  '../Scene/SceneObjectReference.ts': references,
  '../Properties/Animation.ts': animationFields, './Material.ts': load('src/Animation/Material.ts'),
});
const bindingModule = load('src/Animation/Bindings.ts', {
  '../Properties/Animation.ts': animationFields, '../Scene/SceneObjectReference.ts': references,
});
const trackBindings = load('src/Animation/TrackBindings.ts', {
  '../Scene/SceneObjectReference.ts': references,
  './Clip.ts': clipModule, './Bindings.ts': bindingModule, './Sequence.ts': load('src/Animation/Sequence.ts'),
});
const playbackMachine = load('src/Animation/Machine.ts');
const playbackModule = load('src/Animation/Playback.ts', {
  '../Scene/SceneObjectReference': references,
  '../Scene/ReferenceRemapper': sceneImports['../ReferenceRemapper'],
  './TrackBindings': trackBindings,
  './AnimationPlayer': { default: AnimationPlayer },
  './Machine': playbackMachine,
  './Sequence': { ...load('src/Animation/Sequence.ts'), dispatchCrossing: hit => delivered.push(hit.cue.name) },
  './Clip': clipModule,
  './Bindings': bindingModule,
  './Simulation': load('src/Animation/Simulation.ts'),
});

test('component schemas cover every persisted animation field exactly once', () => {
  const { registry } = clipModule;
  const components = componentDefinitions.createPropertyRegistry();
  const ids = new Set();
  for (const component of ['Transform', 'Light', 'Cube', 'Camera', 'ParticleSystem', 'AnimationPlayer']) {
    for (const entry of components.find(component).entries) {
      assert.equal(entry.animatable, !!entry.animation, entry.id);
      if (!entry.animation) continue;
      const { id } = entry.animation;
      assert.equal(entry.animation, registry[id]);
      assert.equal(entry.animation.component, component);
      assert.equal(entry.path.join('.'), id === 'emissionRate' ? 'emissions.rate' : id);
      assert.ok(!ids.has(id), id);
      ids.add(id);
    }
  }
  assert.equal(ids.size, 22);
  assert.deepEqual(Object.keys(registry).filter(id => !ids.has(id)),
    ['cubeEnabled', 'lightEnabled', 'intensity', 'particleEnabled']);
  assert.equal(componentDefinitions.emissionRate.defaultValue, 2);
  assert.equal(registry.emissionRate.base, 0);
  assert.equal(componentDefinitions.lightProperties.fields.linear.defaultValue, 0.09);
  assert.equal(registry.linear.base, 0);
});

test('camera color tracks affect presentation and release the sampled pose on Stop', async () => {
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Camera' }, new Map([
    ['Transform', { static: true }], ['AnimationPlayer', { autoplay: 1, speed: 1 }],
  ]));
  object.components.Camera = new cameraModule.default({ colorPipeline: 'Linear HDR', exposureEV: -1 });
  const node = new SceneNode.default(1, 1, object, {});
  const tracks = Object.entries({ exposureEV: 2, whiteBalanceK: 3100, tint: -20 }).map(([property, value]) => ({
    target: clipModule.bind({ instancePath: [], nodeId: null }, property),
    channels: { x: [{ time: 0, value, interpolation: 'linear' }] },
  }));
  const clip = { duration: 2, loop: false, tracks };
  const playback = new playbackModule.default(node, { find: () => ({ clip }) });
  const view = { lens: {}, setPose(_, gain, mode, k, tint) { this.color = [gain, k, tint]; } };
  const initial = playback.timelineRevision;
  playback.play();
  const shot = playback.timelineRevision;
  assert.ok(shot > initial);
  await playback.frame(0, { particleSystems: new Set(), updateTransforms() {} }, async () => {});
  assert.equal(node.transformRuntime.isStatic, true);
  node.cameraRuntime.prepareView(view);
  assert.deepEqual(view.color, [4, 3100, -20]);
  assert.equal(node.cameraRuntime.whiteBalanceK, 6500);
  assert.equal(node.cameraRuntime.tint, 0);
  assert.equal(node.cameraRuntime.exposureEV, -1);
  playback.pause();
  playback.play();
  assert.equal(playback.timelineRevision, shot);
  playback.seek(1);
  const seek = playback.timelineRevision;
  assert.ok(seek > shot);
  playback.stop();
  assert.ok(playback.timelineRevision > seek);
  node.cameraRuntime.prepareView(view);
  assert.deepEqual(view.color, [0.5, 6500, 0]);
  assert.equal(object.components.Camera.exposureEV.override, false);
});

test('steady playback reuses sparse bindings and reads live vectors without resolving descriptors', async t => {
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Actor' }, new Map([
    ['Transform', { translate: [10, 20, 30] }],
    ['AnimationPlayer', { autoplay: 1, speed: 1 }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const makeClip = (axis, value) => ({ duration: 2, loop: true, tracks: [{
    target: clipModule.rootPosition, channels: { [axis]: [{ time: 0, value, interpolation: 'linear' }] },
  }] });
  const clips = [makeClip('z', 7), makeClip('x', 8)];
  const playback = new playbackModule.default(node, { find: id => ({ clip: clips[id - 1] }) });
  const graph = { particleSystems: new Set(), updateTransforms() {} };
  playback.play();
  const targets = playback.targets;
  assert.equal(targets.size, 1);
  const guards = [
    [clipModule, 'propertySpec'], [clipModule, 'constrain'], [references, 'referenceKey'],
    [references, 'descendants'], [bindingModule, 'readProperties'], [playback, 'rebuild'],
    [playback, 'compilePlayer'], [playback, 'layout'], [trackBindings.Destination.prototype, 'bind'],
    [inheritance, 'resolveFields'], [inheritance, 'placementLayers'], [inheritance, 'modifierChain'],
  ].map(([owner, key]) => t.mock.method(owner, key));
  const mixes = t.mock.method(playbackMachine, 'mix');
  const samples = t.mock.method(clipModule, 'sample');
  const track = clips[0].tracks[0];
  const fields = Object.getOwnPropertyDescriptors(track);
  for (const key of ['channels', 'target']) {
    Object.defineProperty(track, key, { get() { throw new Error('Read ' + key + ' after binding'); } });
  }
  for (let i = 0; i < 3; i++) {
    node.transformRuntime.setPosition(i, i + 1, i + 2);
    await playback.frame(i * 100, graph, async () => {});
    assert.deepEqual([...node.renderNode.translate], [i, i + 1, 7]);
    assert.equal(node.positionPreview.positionMask, 4);
  }
  assert.equal(playback.targets, targets);
  for (const guard of guards) {
    assert.equal(guard.mock.callCount(), 0);
    guard.mock.restore();
  }
  // The first request for a different asset is a structural change.
  Object.defineProperties(track, fields);
  assert.throws(() => node.animationPlayerRuntime.play(99), /Unknown animation clip/);
  node.animationPlayerRuntime.play(2);
  assert.deepEqual([...node.renderNode.translate], [8, 3, 4]);
  assert.equal(node.positionPreview.positionMask, 1);
  playback.seek(0.1);
  assert.deepEqual([...node.renderNode.translate], [2, 3, 7]);
  assert.equal(mixes.mock.callCount(), 5);
  assert.equal(samples.mock.callCount(), 5);
  playback.stop();
  assert.deepEqual([...node.renderNode.translate], [10, 20, 30]);
});

test('shared clips play independently on a common clock, with local pause, seek, conflict and stop', async () => {
  function create(id, speed, autoplay) {
    const object = HeadlessSceneObject.fromDescriptor({ id, name: 'Player' }, new Map([
      ['Transform', { translate: [42, 3, 4] }],
      ['AnimationPlayer', { autoplay, speed }],
    ]));
    return new SceneNode.default(id, 1, object, {});
  }
  const root = create(1, 1, 1);
  const child = create(2, 2, 1);
  const manual = create(3, 1, null);
  root.addNode(child);
  root.addNode(manual);
  const target = { component: 'Transform', property: 'translate', nodeId: null, instancePath: [] };
  const x = [{ time: 0, value: 0, interpolation: 'linear' }, { time: 2, value: 10, interpolation: 'linear' }];
  const clip = { duration: 2, loop: true, tracks: [{ target, channels: { x } }] };
  const playback = new playbackModule.default(root, { find: () => ({ clip }) });
  const scene = { updateTransforms() {}, particleSystems: new Set() };
  const frame = ms => playback.frame(ms, scene, async () => {});
  const player = child.sceneObject.components.AnimationPlayer;
  const pos = node => node.renderNode.translate[0];
  assert.equal(pos(root), 42);
  playback.play();
  await frame(1000);
  await frame(1500);
  assert.deepEqual([pos(root), pos(child), pos(manual)], [2.5, 5, 42]);
  playback.control(player, 'pause');
  playback.control(manual.sceneObject.components.AnimationPlayer, 'play', 1);
  playback.setRate(0.5);
  await frame(2500);
  assert.deepEqual([pos(root), pos(child), pos(manual)], [5, 5, 2.5]);
  playback.control(player, 'play');
  await frame(3500);
  assert.equal(pos(child), 0);
  playback.pause();
  await frame(12000);
  assert.equal(playback.time, 1.5);
  playback.seek(0.25);
  assert.deepEqual([pos(root), pos(child), pos(manual)], [1.25, 2.5, 42]);
  playback.seek(1.25);
  assert.equal(pos(child), 7.5);
  playback.control(player, 'stop');
  assert.equal(pos(child), 42);
  playback.stop();
  assert.deepEqual([pos(root), pos(child), pos(manual)], [42, 42, 42]);
  clip.tracks.push({ target: { ...target, nodeId: 2 }, channels: { x, y: x } });
  playback.seek(1);
  assert.match(playback.warning, /conflicting/);
  assert.deepEqual([...child.renderNode.translate], [42, 5, 4]);
  assert.equal(child.positionPreview.positionMask, 2);
  child.transformRuntime.setPosition(99, 22, 33);
  assert.deepEqual([...child.renderNode.translate], [99, 5, 33]);
  playback.stop();
  assert.deepEqual([...child.renderNode.translate], [42, 3, 4]);
});

test('live player speed preserves the current pose, independent commands and bindings across seeks', async () => {
  function create(id) {
    const object = HeadlessSceneObject.fromDescriptor({ id, name: 'Actor' }, new Map([
      ['Transform', { translate: [42, 3, 4] }],
      ['AnimationPlayer', { autoplay: 1, speed: 1 }],
    ]));
    return new SceneNode.default(id, 1, object, {});
  }
  const root = create(1);
  const child = create(2);
  root.addNode(child);
  const player = root.sceneObject.components.AnimationPlayer;
  const live = root.animationPlayerRuntime;
  assert.ok(!mobx.isObservable(live));

  assert.equal(live.autoplay, 1);
  const target = { component: 'Transform', property: 'translate', nodeId: null, instancePath: [] };
  const x = [{ time: 0, value: 0, interpolation: 'linear' }, { time: 8, value: 8, interpolation: 'linear' }];
  const clip = { duration: 8, loop: false, tracks: [{ target, channels: { x } }],
    sequence: [{ kind: 'event', time: 2, name: 'mark' }] };
  const playback = new playbackModule.default(root, { find: () => ({ clip }) });
  const frame = ms => playback.frame(ms, { updateTransforms() {}, particleSystems: [] }, async () => {});
  delivered.length = 0;
  for (const value of [0, -1, NaN, Infinity]) assert.throws(() => { live.speed = value; }, RangeError);
  live.speed = 3;
  playback.play();
  assert.equal(live.speed, 1);
  const bindings = playback.targets;
  const source = playback.sources.get(player);
  await frame(0);
  await frame(1000);
  for (let i = 0; i < 100; i++) live.speed = i + 1;
  live.speed = 2;
  assert.equal(source.events.length, 2);
  assert.equal(playback.status(player).elapsed, 1);
  assert.equal(player.speed.get(), 1);
  assert.equal(child.animationPlayerRuntime.speed, 1);
  await frame(1500);
  assert.deepEqual(delivered, ['mark']);
  assert.equal(root.renderNode.translate[0], 2);
  live.pause();
  live.speed = 4;
  await frame(1750);
  assert.equal(root.renderNode.translate[0], 2);
  live.play();
  await frame(2000);
  assert.equal(root.renderNode.translate[0], 3);
  assert.equal(child.renderNode.translate[0], 2);
  playback.seek(0.5);
  assert.equal(live.speed, 1);
  playback.seek(1.25);
  assert.equal(live.speed, 2);
  assert.equal(root.renderNode.translate[0], 1.5);
  playback.seek(2);
  assert.equal(live.speed, 4);
  assert.equal(root.renderNode.translate[0], 3);
  assert.deepEqual(delivered, ['mark', 'mark']);
  player.speed.replace(3);
  assert.equal(live.speed, 3);
  assert.equal(playback.status(player).elapsed, 3);
  assert.equal(playback.targets, bindings);
  assert.equal(playback.sources.get(player), source);
  live.stop();
  assert.equal(root.renderNode.translate[0], 42);
  live.speed = 5;
  assert.equal(playback.status(player), undefined);
  live.play(1);
  assert.equal(playback.status(player).elapsed, 0);
  assert.equal(live.speed, 5);
  await frame(3000);
  await frame(10000);
  assert.equal(playback.playing, false);
  playback.play();
  assert.equal(live.speed, 1);
  await frame(11000);
  await frame(12250);
  assert.equal(live.speed, 2);
  assert.equal(root.renderNode.translate[0], 1.5);
  playback.stop();
  assert.equal(live.speed, 3);
  assert.equal(player.hasOverrides, false);
  assert.equal(playback.sources.size, 0);
  playback.play();
  assert.equal(live.speed, 3);
  playback.seek(1);
  const spans = [];
  const dispose = mobx.autorun(() => spans.push(playback.span));
  live.speed = 0.5;
  assert.deepEqual(spans, [8, 11]);
  dispose();
  player.autoplay.replace(null);
  assert.equal(live.autoplay, null);
  assert.equal(live.speed, 0.5);
  assert.equal(playback.status(player), undefined);
  assert.equal(playback.span, 8);
  playback.stop();
  delivered.length = 0;
});

test('finite scene playback holds the last pose, replays and waits for live particles', async () => {
  function create(id, speed, autoplay) {
    const object = HeadlessSceneObject.fromDescriptor({ id, name: 'Actor' }, new Map([
      ['Transform', { translate: [42, 3, 4] }],
      ['AnimationPlayer', { autoplay, speed }],
    ]));
    return new SceneNode.default(id, 1, object, {});
  }
  const root = create(1, 2, 1);
  const child = create(2, 1, 1);
  root.addNode(child);
  root.addNode(create(3, 0.5, null));
  const target = { component: 'Transform', property: 'translate', nodeId: null, instancePath: [] };
  const x = [{ time: 0, value: 0, interpolation: 'linear' }, { time: 2, value: 10, interpolation: 'linear' }];
  const clip = { duration: 2, loop: false, tracks: [{ target, channels: { x } }],
    sequence: [{ kind: 'event', time: 2, name: 'done' }] };
  const playback = new playbackModule.default(root, { find: () => ({ clip }) });
  const scene = { updateTransforms() {}, particleSystems: [] };
  const frame = ms => playback.frame(ms, scene, async () => {});
  delivered.length = 0;
  playback.setRate(2);
  playback.play();
  await frame(0);
  await frame(600);
  assert.equal(playback.playing, true);
  await frame(1150);
  await frame(1500);
  assert.deepEqual([playback.time, playback.playing, playback.active], [2, false, true]);
  assert.equal(child.renderNode.translate[0], 10);
  assert.deepEqual(delivered, ['done', 'done']);
  playback.play();
  await frame(2000);
  assert.equal(child.renderNode.translate[0], 0);
  const emitter = { resetSimulation() {}, needsPlayback: true };
  scene.particleSystems.push(emitter);
  await frame(3000);
  assert.equal(playback.playing, true);
  emitter.needsPlayback = false;
  await frame(3500);
  assert.equal(playback.playing, false);
  playback.stop();
  assert.equal(child.renderNode.translate[0], 42);
  delivered.length = 0;
});

test('scene sequences sample nested clips on seek and dispatch only on playback', async () => {
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Player' }, new Map([
    ['Transform', { translate: [42, 3, 4] }],
    ['AnimationPlayer', { autoplay: 1, speed: 2 }],
  ]));
  const root = new SceneNode.default(1, 1, object, {});
  const target = { component: 'Transform', property: 'translate', nodeId: null, instancePath: [] };
  const x = [{ time: 0, value: 0, interpolation: 'linear' }, { time: 1, value: 10, interpolation: 'linear' }];
  const clips = {
    1: { duration: 2, loop: true, tracks: [], sequence: [
      { kind: 'event', time: 0, name: 'start' }, { kind: 'clip', time: 0.5, clipId: 2 },
    ] },
    2: { duration: 1, loop: false, tracks: [{ target, channels: { x } }],
      sequence: [{ kind: 'event', time: 0.5, name: 'middle' }] },
  };
  const playback = new playbackModule.default(root, { find: id => ({ clip: clips[id] }) });
  const frame = ms => playback.frame(ms, { updateTransforms() {}, particleSystems: [] }, async () => {});
  playback.play();
  await frame(0);
  await frame(500);
  assert.equal(root.renderNode.translate[0], 5);
  await frame(1000);
  assert.equal(root.renderNode.translate[0], 42);
  assert.deepEqual(delivered, ['start', 'middle', 'start']);
  playback.seek(0.5);
  assert.equal(root.renderNode.translate[0], 5);
  playback.play();
  await frame(2000);
  await frame(2100);
  assert.deepEqual(delivered, ['start', 'middle', 'start']);
  playback.stop();
});

test('machine playback blends layers, replays parameter changes and preserves the authored transform', async () => {
  const machine = {
    entry: 'a', enabled: true, states: [{ id: 'a', clipId: 1 }, { id: 'b', clipId: 2 }],
    transitions: [{ from: 'a', to: 'b', fade: 1, condition: { parameter: 'p', op: '>', value: 0 } }],
    parameters: [{ id: 'p', name: 'Run', value: 0 }], layers: [{ clipId: 3, weight: 0.25 }],
  };
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Actor' }, new Map([
    ['Transform', { translate: [42, 3, 4] }],
    ['AnimationPlayer', { autoplay: null, speed: 2, machine }],
  ]));
  const root = new SceneNode.default(1, 1, object, {});
  const player = object.components.AnimationPlayer;
  const target = { component: 'Transform', property: 'translate', nodeId: null, instancePath: [] };
  const assets = [0, 0, 8, 16].map(value => ({ clip: { duration: 2, loop: false,
    tracks: [{ target, channels: { x: [{ time: 0, value, interpolation: 'step' }] } }] } }));
  delivered.length = 0;
  assets[1].clip.loop = true;
  assets[1].clip.sequence = [{ kind: 'event', time: 0, name: 'enter A' }, { kind: 'event', time: 2, name: 'exit A' }];
  assets[2].clip.sequence = [{ kind: 'event', time: 0, name: 'enter B' }];
  const playback = new playbackModule.default(root, { find: id => assets[id] });
  const frame = ms => playback.frame(ms, { updateTransforms() {}, particleSystems: [] }, async () => {});
  playback.play();
  await frame(0);
  assert.equal(root.renderNode.translate[0], 4);
  await frame(500);
  const live = root.animationPlayerRuntime;
  assert.ok(Object.isFrozen(live.machine.states[0]));
  const timeline = playback.status(player).timeline;
  live.speed = 4;
  live.speed = 2;
  assert.equal(playback.status(player).timeline, timeline);
  assert.equal(live.getParameter('Run'), 0);
  live.setParameter('Run', 1);
  assert.equal(live.getParameter('Run'), 1);
  await frame(750);
  assert.equal(root.renderNode.translate[0], 7);
  playback.control(player, 'pause');
  await frame(1000);
  assert.equal(root.renderNode.translate[0], 7);
  playback.control(player, 'play');
  await frame(1250);
  assert.equal(root.renderNode.translate[0], 10);
  playback.seek(0.25);
  assert.equal(live.getParameter('Run'), 0);
  assert.equal(root.renderNode.translate[0], 4);
  playback.seek(0.75);
  assert.equal(live.getParameter('Run'), 1);
  assert.equal(root.renderNode.translate[0], 7);
  assert.equal(player.machine.get().parameters[0].value, 0);
  assert.deepEqual(delivered, ['enter A', 'enter B']);
  playback.stop();
  assert.equal(live.getParameter('Run'), 0);
  delivered.length = 0;
  player.machine.replace({
    ...machine, transitions: [{ from: 'a', to: 'b', fade: 1 }],
  });
  assert.equal(playback.span, 2);
  playback.play();
  await frame(2000);
  await frame(3250);
  assert.equal(root.renderNode.translate[0], 7);
  assert.deepEqual(delivered, ['enter A', 'exit A', 'enter B']);
  await frame(4250);
  assert.deepEqual([playback.time, playback.playing], [2, false]);
  playback.stop();
  assert.equal(root.renderNode.translate[0], 42);
});

test('point light layers use live attenuation and paused preview restores the scene on unpin', async () => {
  const machine = {
    enabled: true, entry: 'base', states: [{ id: 'base', clipId: 1 }], transitions: [], parameters: [],
    layers: [{ clipId: 2, weight: 0.5 }],
  };
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Lamp' }, new Map([
    ['Transform', { translate: [1, 2, 3] }],
    ['Light', { lightType: 'point', constant: 1, linear: 2, quadratic: 3 }],
    ['AnimationPlayer', { autoplay: null, speed: 1, machine }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const tracks = ['translate', 'constant', 'linear', 'quadratic'].map(property => ({
    target: clipModule.bind(clipModule.rootPosition, property),
    channels: { x: [{ time: 0, value: 0, interpolation: 'linear' }] },
  }));
  const clips = [{ duration: 2, tracks: [] }, { duration: 2, tracks }];
  const playback = new playbackModule.default(node, { find: id => ({ clip: clips[id - 1] }) });
  const frame = () => playback.frame(0, { particleSystems: [], updateTransforms() {} }, async () => {});
  const attenuation = () => [node.light.props.constant, node.light.props.linear, node.light.props.quadratic];
  playback.seek(0.5);
  Object.assign(node.lightRuntime, { constant: 4, linear: 6, quadratic: 8 });
  node.transformRuntime.setPosition(10, 20, 30);
  await frame();
  assert.deepEqual(attenuation(), [2, 3, 4]);
  assert.deepEqual([...node.renderNode.translate], [5, 20, 30]);
  const probe = new mobx.Reaction('live scalar sampling', () => {}, error => { throw error; });
  try {
    probe.track(() => playback.apply(0.5, true));
    assert.deepEqual(mobx.getDependencyTree(probe).dependencies ?? [], []);
  } finally {
    probe.dispose();
  }
  const preview = { position: [0, 2, 3], components: { linear: [9] } };
  playback.pin({ node, clip: clips[1], time: 0.25, overlays: [{ node, preview }] });
  playback.apply(0.25, true);
  assert.deepEqual([...node.renderNode.translate], [0, 2, 3]);
  await frame();
  assert.equal(node.light.props.linear, 9);
  node.lightRuntime.linear = 12;
  node.transformRuntime.setPosition(12, 22, 32);
  assert.deepEqual([...node.renderNode.translate], [0, 2, 3]);
  playback.pin();
  assert.equal(playback.playing, false);
  assert.deepEqual([...node.renderNode.translate], [6, 22, 32]);
  assert.deepEqual(attenuation(), [2, 6, 4]);
  playback.stop();
  assert.deepEqual(attenuation(), [1, 2, 3]);
  assert.deepEqual([...node.renderNode.translate], [1, 2, 3]);
  playback.pin({ node, clip: clips[1], time: 0, overlays: [{ node, preview }] });
  await frame();
  playback.pin();
  assert.equal(node.positionPreview, undefined);
  assert.deepEqual(attenuation(), [1, 2, 3]);
});

test('nested material animation mixes alpha with a layer and preserves unkeyed instance values', () => {
  const property = 'material:Cube:4:color:legacy_tint';
  const machine = {
    enabled: true, entry: 'a', states: [{ id: 'a', clipId: 1 }], transitions: [], parameters: [],
    layers: [{ clipId: 3, weight: 0.5 }],
  };
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Tint' }, new Map([
    ['Transform', { translate: [1, 2, 3] }], ['Cube', {}],
    ['AnimationPlayer', { autoplay: null, speed: 1, machine }],
  ]));
  const root = new SceneNode.default(1, 1, object, {});
  const base = [0.25, 0.5, 0.75, 1];
  Object.defineProperty(root, 'animatedMaterials', { value: { [property]: base } });
  const target = { component: 'Cube', property, nodeId: null, instancePath: [] };
  const key = (time, value) => ({ time, value, interpolation: 'linear' });
  const clips = {
    1: { duration: 3, tracks: [], sequence: [{ kind: 'clip', time: 1, clipId: 2 }] },
    2: { duration: 2, tracks: [{ target, channels: { w: [key(0, 0), key(2, 1)] } }] },
    3: { duration: 3, tracks: [{ target, channels: { w: [key(0, 1)] } }] },
  };
  const playback = new playbackModule.default(root, { find: id => ({ clip: clips[id] }) });
  assert.equal(playback.shaderTime, undefined);
  playback.seek(2);
  assert.equal(playback.shaderTime, 2);
  assert.deepEqual([...root.positionPreview.components[property]], [0.25, 0.5, 0.75, 0.75]);
  playback.seek(1);
  assert.equal(root.positionPreview.components[property][3], 0.5);
  playback.pin({ node: root, clip: clips[2], time: 0.125, overlays: [] });
  assert.equal(playback.shaderTime, 0.125);
  playback.pin();
  assert.equal(playback.shaderTime, 1);
  playback.stop();
  assert.equal(playback.shaderTime, undefined);
  assert.equal(root.positionPreview, undefined);
  assert.deepEqual(base, [0.25, 0.5, 0.75, 1]);
});

function editEmission(node, name, value) {
  node.scene.setComponentProperty(node, {
    componentType: 'ParticleSystem', path: ['emissions', name], grouping: 'discrete',
    field: node.sceneObject.components.ParticleSystem.emissions[name],
  }, value);
}

test('disabled prefab emissions survive reload and revert independently of the rate', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const prefab = await createScene(db, 'Emitter');
    const main = await createScene(db, 'Emissions override');
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2)",
      [prefab.objectId, JSON.stringify({ emissions: { rate: 5 } })]);
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, second] = scene.root.children;
    const emissions = node => node.sceneObject.components.ParticleSystem.emissions;
    editEmission(first, 'enabled', false);
    await scene.pendingSaves;
    assert.equal(first.particleRuntime.emissionsEnabled, false);
    assert.equal(second.particleRuntime.emissionsEnabled, true);
    const reopened = await PropertyScene.fromDescriptor(main);
    const instance = reopened.root.children.find(node => node.actualNodeId === first.actualNodeId);
    const verify = enabled => {
      assert.equal(instance.particleRuntime.emissionsEnabled, enabled);
      assert.equal(instance.particleRuntime.emissionRate, 5);
      assert.equal(emissions(instance).enabled.override, !enabled);
    };
    verify(false);
    await reopened.revertOverride(instance, instance.modifierNode, 'ParticleSystem', 'emissions.enabled');
    verify(true);
    await reopened.stepSceneHistory('undo');
    verify(false);
    await reopened.stepSceneHistory('redo');
    verify(true);
    assert.deepEqual([...reopened.saveErrors.values()], []);
  } finally {
    await db.end();
  }
});

test('applying a base field respects intermediate masks, local siblings and live state across replay', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const base = await createScene(db, 'Emitter');
    const derived = await createScene(db, 'Fire');
    const world = await createScene(db, 'World');
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2)",
      [base.objectId, JSON.stringify({ emissions: { rate: 12 } })]);
    const emitter = node => node.sceneObject.components.ParticleSystem.emissions;
    const group = await PropertyScene.fromDescriptor(derived);
    await group.instantiatePrefab(base.id, group.root);
    editEmission(group.root.children[0], 'rate', 20);
    await group.pendingSaves;
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(derived.id, scene.root);
    await scene.instantiatePrefab(derived.id, scene.root);
    await scene.instantiatePrefab(base.id, scene.root);
    const [first, second, direct] = scene.root.children;
    const source = first.children[0];
    const masked = second.children[0];
    editEmission(source, 'enabled', false);
    editEmission(source, 'rate', 30);
    await scene.pendingSaves;
    const inherited = scene.getInheritedObject(source).components.ParticleSystem.emissions;
    assert.equal(inherited.rate.get(), 20);
    assert.equal(inherited.enabled.get(), true);
    assert.equal(inherited.rate.override, false);
    masked.particleRuntime.emissionRate = 999;
    direct.particleRuntime.emissionsEnabled = false;

    function verify(applied) {
      assert.equal(scene.treeError, null);
      assert.deepEqual([...scene.saveErrors.values()], []);
      assert.equal(emitter(source).rate.override, !applied);
      assert.equal(source.particleRuntime.emissionRate, applied ? 20 : 30);
      assert.equal(emitter(source).enabled.override, true);
      assert.equal(source.particleRuntime.emissionsEnabled, false);
      assert.equal(emitter(masked).rate.get(), 20);
      assert.equal(masked.particleRuntime.emissionRate, 999);
      assert.equal(direct.particleRuntime.emissionRate, applied ? 30 : 12);
      assert.equal(direct.particleRuntime.emissionsEnabled, false);
    }
    const apply = scene.getApplyTargets(source, 'ParticleSystem', 'emissions.rate')
      .find(item => item.label === 'Apply to Emitter');
    assert.ok(apply);
    apply.action();
    await scene.pendingSaves;
    await delay(0);
    verify(true);
    await scene.stepSceneHistory('undo');
    verify(false);
    await scene.stepSceneHistory('redo');
    verify(true);
    const loaded = await PropertyScene.fromDescriptor(world);
    const find = root => loaded.root.children.find(node => node.actualNodeId === root.actualNodeId);
    assert.equal(emitter(find(first).children[0]).enabled.toDescriptor(true), false);
    assert.equal(emitter(find(first).children[0]).rate.override, false);
    assert.equal(find(first).children[0].particleRuntime.emissionRate, 20);
    assert.equal(find(second).children[0].particleRuntime.emissionRate, 20);
    assert.equal(find(direct).particleRuntime.emissionRate, 30);
    assert.equal(find(direct).particleRuntime.emissionsEnabled, true);
  } finally {
    await db.end();
  }
});

test('nested prefab emission rates isolate live writes and restore authored values without disturbing redo', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const base = await createScene(db, 'Emitter');
    const prefab = await createScene(db, 'Fire');
    const main = await createScene(db, 'World');
    const descriptor = { emissions: { rate: 100 } };
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2)",
      [base.objectId, JSON.stringify(descriptor)]);
    const rate = node => node.sceneObject.components.ParticleSystem.emissions.rate;
    const group = await PropertyScene.fromDescriptor(prefab);
    await group.instantiatePrefab(base.id, group.root);
    editEmission(group.root.children[0], 'rate', 200);
    await group.pendingSaves;
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, second, third] = scene.root.children.map(node => node.children[0]);
    editEmission(third, 'rate', 350);
    await scene.pendingSaves;
    const a = first.particleRuntime;
    const b = second.particleRuntime;
    assert.notEqual(a, b);
    assert.equal(mobx.isObservable(a), false);
    assert.deepEqual([a.emissionRate, b.emissionRate], [200, 200]);
    editEmission(first, 'rate', 300);
    await scene.pendingSaves;
    editEmission(first, 'rate', 400);
    await scene.pendingSaves;
    await scene.stepSceneHistory('undo');
    assert.equal(a.emissionRate, 300);
    assert.ok(scene.canRedoScene);
    const history = () => JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
    const before = history();
    const saved = async () => (await db.query(
      'select scene_object from node_modifications where scene_id in ($1,$2) order by scene_id,node_id,path_id',
      [main.id, prefab.id],
    )).rows;
    const stored = await saved();
    const playback = new playbackModule.default(scene.root, {});
    const enqueue = scene.saves.enqueue;
    let writes = 0;
    scene.saves.enqueue = (...args) => { writes++; return enqueue.apply(scene.saves, args); };
    a.emissionRate = 0;
    playback.play();
    assert.equal(a.emissionRate, 300);
    a.emissionRate = 500;
    a.update({ duration: 12, startSpeed: { value: [9, 9] }, lifetimeVelocity: { enabled: true } });
    a.update({ collision: { enabled: true, bounce: 0.75, dampen: 0.25 },
      renderer: { mode: 'Mesh', meshId: 55, materialId: 29 } });
    assert.equal(b.settings.renderer.meshId, undefined);
    assert.equal(b.settings.renderer.materialId, undefined);
    const modules = node => node.sceneObject.components.ParticleSystem.emissions.runtime.modules;
    assert.equal(modules(first).velocityEnabled, true);
    assert.equal(modules(second).collisionEnabled, false);
    const sampleSpeed = node => node.sceneObject.components.ParticleSystem.emissions.runtime.samplers.startSpeed(0);
    assert.equal(sampleSpeed(first), 9);
    assert.equal(sampleSpeed(second), 1);
    a.replaceBursts([{ time: 0, count: { value: [1, 2] }, cycles: 0, interval: 1, probability: 1 }]);
    assert.equal(b.settings.duration, 5);
    assert.equal(b.settings.emissions.bursts.length, 0);
    playback.pause();
    playback.play();
    assert.deepEqual([a.emissionRate, b.emissionRate], [500, 200]);
    assert.deepEqual([rate(first).get(), rate(second).get()], [300, 200]);
    assert.deepEqual([rate(first).override, rate(second).override], [true, false]);
    assert.equal(a.settings.duration, 12);
    assert.equal(a.settings.renderer.meshId, 55);
    assert.equal(a.settings.renderer.materialId, 29);
    assert.equal(modules(first).collisionEnabled, true);
    assert.equal(modules(first).velocityRetention, 0.75);
    assert.equal(a.settings.emissions.bursts[0].cycles, 0);
    playback.stop();
    assert.equal(a.settings.duration, 5);
    assert.equal(a.settings.renderer.meshId, undefined);
    assert.equal(a.settings.renderer.materialId, undefined);
    assert.equal(sampleSpeed(first), 1);
    assert.equal(modules(first).velocityEnabled, false);
    assert.equal(modules(first).collisionEnabled, false);
    assert.equal(modules(first).velocityRetention, 1);
    assert.equal(a.settings.lifetimeVelocity.enabled, false);
    assert.equal(a.settings.emissions.bursts.length, 0);
    assert.deepEqual([a.emissionRate, b.emissionRate], [300, 200]);
    await scene.pendingSaves;
    scene.saves.enqueue = enqueue;
    assert.equal(writes, 0);
    assert.equal(history(), before);
    assert.deepEqual(await saved(), stored);
    await scene.stepSceneHistory('redo');
    assert.equal(a.emissionRate, 400);
    await scene.stepSceneHistory('undo');
    const c = third.particleRuntime;
    c.emissionRate = 801;
    b.emissionRate = 701;
    await scene.revertOverride(first, first.getTopLevelModifierNode().modifierNode, 'ParticleSystem', 'emissions.rate');
    assert.deepEqual([a.emissionRate, b.emissionRate, c.emissionRate], [200, 701, 801]);
    const enabled = first.sceneObject.components.ParticleSystem.emissions.enabled;
    scene.setComponentProperty(first, {
      componentType: 'ParticleSystem', path: ['emissions', 'enabled'], field: enabled, defaultValue: true, grouping: 'discrete',
    }, false);
    await scene.pendingSaves;
    a.emissionRate = 601;
    await scene.stepSceneHistory('undo');
    assert.equal(enabled.override, false);
    assert.equal(a.emissionsEnabled, true);
    assert.deepEqual([a.emissionRate, b.emissionRate, c.emissionRate], [601, 701, 801]);
    const untouched = [];
    const update = third.sceneObject.updateComponent.bind(third.sceneObject);
    third.sceneObject.updateComponent = (...args) => { untouched.push(args[0]); update(...args); };
    editEmission(first, 'rate', 250);
    await scene.pendingSaves;
    const apply = scene.getApplyTargets(first, 'ParticleSystem', 'emissions.rate')
      .find(item => item.label === 'Apply as override in Fire');
    assert.ok(apply);
    apply.action();
    await scene.pendingSaves;
    await delay(0);
    assert.deepEqual([a.emissionRate, b.emissionRate], [250, 250]);
    assert.equal(c.emissionRate, 801);
    assert.equal(c.variableRate, true);
    assert.equal(rate(third).get(), 350);
    const reopened = await PropertyScene.fromDescriptor(main);
    const values = new Map(reopened.root.children.map(root => {
      const field = rate(root.children[0]);
      return [root.actualNodeId, [field.get(), field.override]];
    }));
    assert.deepEqual(scene.root.children.map(root => values.get(root.actualNodeId)),
      [[250, false], [250, false], [350, true]]);
    await scene.stepSceneHistory('undo'); // Apply
    await scene.stepSceneHistory('undo'); // Temporary 250 override
    await scene.stepSceneHistory('undo'); // Revert
    assert.deepEqual([a.emissionRate, b.emissionRate], [300, 200]);
    assert.deepEqual(untouched, []);
    assert.equal(c.emissionRate, 801);
    assert.deepEqual((await db.query("select props from components where scene_object_id=$1 and type='ParticleSystem'",
      [base.objectId])).rows[0].props, descriptor);
    assert.deepEqual([...scene.saveErrors.values()], []);
  } finally {
    await db.end();
  }
});

test('nested animated particle placements replay current live settings and keep prefab history isolated', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  let base;
  try {
    base = await createScene(db, 'Sparks');
    const prefab = await createScene(db, 'Torch');
    const main = await createScene(db, 'Courtyard');
    const descriptor = {
      duration: 1, loop: false, emissions: { rate: 2 }, shape: { type: 'Box' },
      startSpeed: { value: [1, 1] }, lifetime: { value: [0.75, 0.75] },
      renderer: { enabled: true }, collision: { enabled: false },
    };
    const player = { autoplay: 1, speed: 1 };
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2),($1,'AnimationPlayer',$3)",
      [base.objectId, JSON.stringify(descriptor), JSON.stringify(player)]);
    const group = await PropertyScene.fromDescriptor(prefab);
    await group.instantiatePrefab(base.id, group.root);
    editEmission(group.root.children[0], 'rate', 4);
    await group.pendingSaves;
    const scene = await PropertyScene.fromDescriptor(main);
    await scene.instantiatePrefab(prefab.id, scene.root);
    await scene.instantiatePrefab(prefab.id, scene.root);
    const [first, second] = scene.root.children.map(node => node.children[0]);
    const a = first.particleRuntime;
    const b = second.particleRuntime;
    editEmission(first, 'rate', 6);
    await scene.pendingSaves;
    const persisted = async () => (await db.query(
      'select scene_object from node_modifications where scene_id in ($1,$2) order by scene_id,node_id,path_id',
      [main.id, prefab.id],
    )).rows;
    const history = () => JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
    const before = history();
    const stored = await persisted();
    const pending = scene.saves.enqueue;
    let writes = 0;
    scene.saves.enqueue = (...args) => { writes++; return pending.apply(scene.saves, args); };
    const graph = new SceneGraph();
    graph.addNode(scene.root.renderNode);
    assert.equal(graph.particleSystems.size, 2);
    const target = { component: 'ParticleSystem', property: 'emissionRate', nodeId: null, instancePath: [] };
    const clip = { duration: 1, loop: false, tracks: [{
      target, channels: { x: [{ time: 0, value: 8, interpolation: 'step' }] },
    }] };
    const playback = new playbackModule.default(scene.root, { find: () => ({ clip }) });
    const camera = { cameraToWorld: matrix.mat4.translation([0, 0, 8]) };
    async function frame(now) {
      await playback.frame(now, graph, async (ms, dt) => {
        for (const system of graph.particleSystems) await system.update(ms, dt, camera);
      });
      for (const system of graph.particleSystems) await system.present(camera);
    }
    const snapshot = node => [...node.particleSystem.particles.values()].map(p =>
      [p.startTime, ...p.position, ...p.velocity, ...p.drawable.color, ...p.renderNode.transform]);
    playback.play();
    assert.deepEqual([a.emissionRate, b.emissionRate], [6, 4]);
    a.emissionRate = 0;
    a.update({ startSpeed: { value: [3, 3] }, lifetimeSize: { enabled: true } });
    await frame(0);
    await frame(250);
    playback.pause();
    assert.equal(first.positionPreview.components.emissionRate[0], 8);
    assert.ok(snapshot(first).length > 1);
    assert.equal(a.emissionRate, 0);
    assert.equal(b.emissionRate, 4);
    assert.equal(snapshot(first)[0][6], 3);
    assert.equal(snapshot(second)[0][6], 1);
    const sibling = snapshot(second);
    // A backward seek reconstructs the entire prefix with the current live values.
    a.update({ startSpeed: { value: [5, 5] } });
    playback.play();
    await frame(500);
    await frame(750);
    playback.seek(0.25);
    await frame(750);
    const replayed = snapshot(first);
    assert.equal(replayed[0][6], 5);
    assert.deepEqual(snapshot(second), sibling);
    playback.seek(0);
    await frame(750);
    playback.seek(0.25);
    await frame(750);
    assert.deepEqual(snapshot(first), replayed);
    playback.control(first.sceneObject.components.AnimationPlayer, 'stop');
    playback.seek(0.625);
    await frame(750);
    assert.equal(first.particleSystem.preview?.emissionRate, undefined);
    assert.ok(snapshot(first).every(row => row[0] <= 250));
    assert.ok(snapshot(second).some(row => row[0] > 250));
    playback.play();
    await frame(1000);
    await frame(2500);
    assert.equal(playback.playing, false);
    assert.equal(first.particleSystem.needsPlayback, false);
    playback.play();
    assert.equal(playback.time, 0);
    assert.deepEqual([a.emissionRate, b.emissionRate], [6, 4]);
    assert.equal(a.settings.startSpeed.value[0], 1);
    await frame(2600);
    playback.stop();
    assert.equal(first.particleSystem.particles.size, 0);
    await scene.pendingSaves;
    scene.saves.enqueue = pending;
    assert.equal(writes, 0);
    assert.equal(history(), before);
    assert.deepEqual(await persisted(), stored);
    assert.deepEqual((await db.query("select props from components where scene_object_id=$1 and type='ParticleSystem'",
      [base.objectId])).rows[0].props, descriptor);
    const apply = scene.getApplyTargets(first, 'ParticleSystem', 'emissions.rate')
      .find(entry => entry.label === 'Apply as override in Torch');
    assert.ok(apply);
    apply.action();
    await scene.pendingSaves;
    await delay(0);
    assert.deepEqual([a.emissionRate, b.emissionRate], [6, 6]);
    await scene.stepSceneHistory('undo');
    assert.deepEqual([a.emissionRate, b.emissionRate], [6, 4]);
    await scene.stepSceneHistory('redo');
    assert.deepEqual([a.emissionRate, b.emissionRate], [6, 6]);
    await scene.stepSceneHistory('undo');
    await scene.revertOverride(first, first.getTopLevelModifierNode().modifierNode, 'ParticleSystem', 'emissions.rate');
    assert.deepEqual([a.emissionRate, b.emissionRate], [4, 4]);
    assert.equal(scene.saveErrors.size, 0);
  } finally {
    // The in-memory clip ID may be assigned to a real project clip in a later test.
    if (base) await db.query("delete from components where scene_object_id=$1 and type='AnimationPlayer'", [base.objectId]);
    await db.end();
  }
});

test('sparse fades read current live scalars, release masks and never sample particle distributions', async t => {
  const machine = {
    enabled: true, entry: 'a', states: ['a', 'b'].map((id, i) => ({ id, clipId: i + 1, name: id, x: i, y: 0 })),
    transitions: [{ from: 'a', to: 'b', fade: 1 }], parameters: [], layers: [],
  };
  const object = sceneObjectModule.default.fromDescriptor({
    id: 1, name: 'Emitter', components: ['Transform', 'Light', 'ParticleSystem', 'AnimationPlayer'],
  }, new Map([
    ['Transform', {}], ['Light', { lightType: 'spot', spotRange: 10, lightingMode: 'Physical', useTemperature: true }],
    ['ParticleSystem', { emissions: { rate: 10 }, lifetime: { value: [5, 5] } }],
    ['AnimationPlayer', { autoplay: null, speed: 1, machine }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const track = (property, value) => ({ target: clipModule.bind(clipModule.rootPosition, property),
    channels: { x: [{ time: 0, value, interpolation: 'step' }] } });
  const clips = [
    { duration: 2, tracks: [track('enabled', 1), track('spotRange', 20), track('spotInnerAngle', 10),
      track('luminousFlux', 400), track('sourceRadius', 0.5), track('temperatureK', 3000),
      track('spotOuterAngle', 40), track('emissionRate', 0), track('startSpeed', 6), track('lifetime', 4),
      track('gravityModifier', 2)] },
    { duration: 2, tracks: [] },
  ];
  const playback = new playbackModule.default(node, { find: id => ({ clip: clips[id - 1] }) });
  playback.play();
  const targets = playback.targets;
  const light = node.lightRuntime;
  const particles = node.particleRuntime;
  node.transformRuntime.enabled = false;
  Object.assign(light, { spotRange: 40, spotInnerAngle: 20, spotOuterAngle: 80,
    luminousFlux: 1600, sourceRadius: 0.25, temperatureK: 5000 });
  particles.emissionRate = 8;
  particles.update({ startSpeed: { value: [2, 2] }, lifetime: { value: [8, 8] }, gravityModifier: { value: [6, 6] } });
  const pose = () => {
    const p = node.particleSystem.preview;
    return [p.emissionRate[0], p.startSpeed[0], p.lifetime[0], p.gravityModifier[0]];
  };
  playback.seek(2.25);
  assert.equal(node.renderNode.enabled, true);
  assert.equal(node.transformRuntime.enabled, false);
  assert.deepEqual(pose(), [2, 5, 5, 3]);
  assert.equal(particles.emissionRate, 8);
  assert.equal(light.spotRange, 40);
  assert.equal(node.light.props.spotRange, 25);
  assert.deepEqual([node.light.props.luminousFlux, node.light.props.sourceRadius, node.light.props.temperatureK],
    [700, 0.4375, 3500]);
  playback.seek(2.5);
  assert.equal(node.renderNode.enabled, false);
  node.transformRuntime.enabled = true;
  assert.equal(node.renderNode.enabled, true);
  assert.deepEqual([node.light.props.spotRange, node.light.props.spotInnerAngle, node.light.props.spotOuterAngle],
    [30, 15, 60]);
  particles.update({
    startSpeed: { type: 'Random', value: [3, 9] },
    lifetime: { type: 'Curve', curve: [particleCurve(0, 1)] },
    gravityModifier: { type: 'RandomCurve', curve: [particleCurve(0, 1), particleCurve(1, 0)] },
  });
  const samplers = particles.samplers;
  const spies = ['startSpeed', 'lifetime', 'gravityModifier'].map(key => t.mock.method(samplers, key));
  const snapshot = t.mock.getter(particles, 'settings');
  particles.emissionRate = 12;
  light.spotRange = 60;
  light.luminousFlux = 1800;
  await playback.frame(100, { particleSystems: [], updateTransforms() {} }, async () => {});
  assert.deepEqual(pose(), [6, 6, 4, 2]);
  assert.equal(node.light.props.spotRange, 40);
  assert.equal(node.light.props.luminousFlux, 1100);
  assert.equal(playback.targets, targets);
  playback.seek(3);
  assert.equal(node.particleSystem.preview, undefined);
  assert.equal(node.light.props.spotRange, 60);
  for (const spy of [...spies, snapshot]) assert.equal(spy.mock.callCount(), 0);
  assert.equal(samplers.startSpeed(0, () => 0.5), 6);
  assert.equal(particles.settings.lifetime.type, 'Curve');
  playback.seek(2.5);
  assert.deepEqual(pose(), [6, 6, 4, 2]);
  node.animationPlayerRuntime.stop();
  assert.equal(node.particleSystem.preview, undefined);
  assert.equal(particles.emissionRate, 12);
  assert.equal(node.light.props.spotRange, 60);
  playback.stop();
  assert.equal(light.spotRange, 10);
  assert.equal(light.luminousFlux, 800);
  assert.equal(particles.emissionRate, 10);
  assert.equal(particles.settings.lifetime.value[0], 5);
});

test('emission tracks mask live writes until release', () => {
  const object = sceneObjectModule.default.fromDescriptor({
    id: 1, name: 'Emitter', components: ['Transform', 'AnimationPlayer', 'ParticleSystem'],
  }, new Map([
    ['Transform', {}],
    ['AnimationPlayer', { autoplay: 1, speed: 1 }],
    ['ParticleSystem', { emissions: { rate: 10 } }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const runtime = node.particleRuntime;
  const props = object.components.ParticleSystem;
  const target = { component: 'ParticleSystem', property: 'emissionRate', nodeId: null, instancePath: [] };
  const x = [{ time: 0, value: 0, interpolation: 'linear' }, { time: 1, value: 100, interpolation: 'linear' }];
  const clip = { duration: 1, loop: false, tracks: [{ target, channels: { x } }] };
  const playback = new playbackModule.default(node, { find: () => ({ clip }) });
  assert.equal(runtime.emissionRate, 10);
  playback.seek(0);
  assert.equal(node.positionPreview.components.emissionRate[0], 0);
  assert.equal(runtime.emissionRate, 10);
  playback.seek(0.5);
  assert.equal(node.positionPreview.components.emissionRate[0], 50);
  assert.equal(runtime.emissionRate, 10);
  runtime.emissionRate = 500;
  assert.equal(runtime.emissionRate, 500);
  assert.equal(props.toDescriptor(false).emissions.rate, 10);
  playback.seek(0.75);
  assert.equal(node.positionPreview.components.emissionRate[0], 75);
  assert.equal(runtime.emissionRate, 500);
  props.emissions.rate.replace(20, false);
  playback.seek(0.25);
  assert.equal(node.positionPreview.components.emissionRate[0], 25);
  assert.equal(runtime.emissionRate, 20);
  playback.stop();
  assert.equal(runtime.emissionRate, 20);
  runtime.emissionRate = 30;
  node.setPositionPreview({ components: { gravityModifier: [1] } });
  node.setPositionPreview();
  assert.equal(runtime.emissionRate, 30);
  node.setPositionPreview({ components: { emissionRate: [40] } });
  node.setPositionPreview();
  assert.equal(runtime.settings.emissions.rate, 30);
});

test('live emission writes and sampled tracks drive simulation without reading the authored wrapper', async () => {
  const emissions = new Emissions({ rate: 2 });
  const system = new ParticleSystem(emissions.runtime);
  const runtime = system.runtime;
  const births = [];
  system.emitOne = time => births.push(time);
  emissions.rate.get = () => { throw new Error('Read authored rate during simulation'); };
  await system.emit(500, system.runtime.emitter);
  assert.deepEqual(births, [500]);
  system.lastTime = 500;
  runtime.emissionRate = 4;
  await system.emit(750, system.runtime.emitter);
  assert.deepEqual(births, [500, 750]);
  system.lastTime = 750;
  system.preview = { emissionRate: [8] };
  assert.equal(runtime.emissionRate, 4);
  await system.emit(1000, system.runtime.emitter);
  assert.deepEqual(births, [500, 750, 875, 1000]);
  system.preview = undefined;
  assert.equal(runtime.emissionRate, 4);
  assert.throws(() => { runtime.emissionRate = Infinity; }, /Invalid emission rate/);
  assert.equal(runtime.emissionRate, 4);
});

function burstEmitter(rows, settings = {}) {
  const bursts = rows.map(row => ({
    time: 0, count: { value: [1, 1] }, cycles: 1, interval: 1, probability: 1, ...row,
  }));
  const props = sceneObjectModule.default.fromDescriptor({ id: 1, components: ['ParticleSystem'], name: 'Burst emitter' }, new Map([
    ['ParticleSystem', {
      duration: 5, loop: false, emissions: { rate: 0, bursts },
      lifetime: { value: [30, 30] }, shape: { enabled: false }, renderer: { enabled: false }, ...settings,
    }],
  ])).components.ParticleSystem;
  const emitter = new ParticleSystem(props.emissions.runtime);
  emitter.renderNode = { active: true, transform: matrix.mat4.identity() };
  return {
    emitter, props,
    tick: time => emitter.update(time, 0, {}),
    births: () => [...emitter.particles.values()].map(p => p.startTime).sort((a, b) => a - b),
  };
}

function particleCurve(start, end) {
  return { points: [{ x: 0, y: start }, { x: 1, y: end }] };
}

// Recorded from the editor samplers at 166d74d before removing the duplicate implementations.
const legacySamples = require('./particle-samples.json');

test('prepared scalar and vector samplers match captured editor curves, ranges and random draw order', () => {
  const { seededRandom } = load('src/Animation/Simulation.ts');
  const a = seededRandom(74);
  const b = seededRandom(74);
  const points = [
    { x: 0.8, y: 1, leftCtrl: { x: -0.1, y: -0.3 } },
    { x: 0.2, y: 0, rightCtrl: { x: 0.1, y: 0.4 } },
  ];
  const times = [-1, 0, 0.1, 0.2, 0.5, 0.8, 1, 1.1];
  for (const type of Object.values(particleTypes.PSValueType)) {
    const descriptor = { type, curve: [{ points }, particleCurve(1, 0)], value: [-2, 5], curveRange: [7, -3] };
    const expected = legacySamples[type];
    const draws = type.startsWith('Random') ? 1 : 0;
    const decoded = particleSchema.particleProperties.decodeOverrides({ lifetime: descriptor });
    const sample = samplers.prepareScalar(decoded.lifetime);
    assert.deepEqual(times.map(t => sample(t, a)), expected.scalar);
    for (let i = 0; i < draws * times.length; i++) b();
    assert.equal(a(), b());
    for (const separateAxes of [false, true]) {
      const vector = new PSValue3D({ type, separateAxes, values: [descriptor, { value: [2, 4] }, descriptor] });
      const sampleInto = samplers.prepareVector(vector.toDescriptor(false));
      const out = [];
      const vectors = separateAxes ? expected.axes : expected.shared;
      for (const [index, t] of times.entries()) {
        sampleInto(t, a, out);
        assert.deepEqual(out, vectors[index]);
        for (let i = 0; i < draws * (separateAxes ? 3 : 1); i++) b();
      }
      assert.equal(a(), b());
    }
  }
  assert.equal(samplers.prepareScalar({})(0, a), 1);
});

test('prepared colors preserve independent RGB and opacity endpoints and one draw per random sample', () => {
  const gradient = value => ({
    alphaKeys: [{ id: 0, position: 0.1, value: 0.2 }, { id: 1, position: 0.6, value: 0.7 }],
    colorKeys: [{ id: 0, position: 0.2, value }, { id: 1, position: 0.8, value: [0, 0, 1] }],
  });
  for (const type of Object.values(particleTypes.PSColorType)) {
    const field = new PSColor({
      type, color: [[0.3, 0.1, 0.2, 1], [0.7, 0.8, 0.1, 0]],
      gradients: [gradient([1, 0, 0]), gradient([0, 1, 0])],
    });
    const sample = samplers.prepareColor(field.toDescriptor(false));
    const out = [];
    for (const [index, t] of [0, 0.1, 0.2, 0.4, 0.6, 0.7, 0.8, 1].entries()) {
      let draws = 0;
      sample(t, () => { draws++; return 0.3; }, out);
      assert.equal(draws, type.startsWith('Random') ? 1 : 0);
      assert.deepEqual(out, legacySamples.colors[type][index]);
    }
  }
});

test('simulation uses live sampler replacements without consulting editor distributions', async () => {
  const { emitter, props, tick, births } = burstEmitter([{}], {
    shape: { type: 'Box' }, lifetimeVelocity: { enabled: true }, lifetimeRotation: { enabled: true },
    lifetimeColor: { enabled: true }, lifetimeSize: { enabled: true }, renderer: { enabled: true },
  });
  const { runtime } = emitter;
  emitter.resetSimulation(load('src/Animation/Simulation.ts').seededRandom(19));
  const forbidden = () => { throw new Error('Read editor sampler'); };
  props.emissions.bursts.get = forbidden;
  const size = runtime.samplers.startSize;
  runtime.update({ lifetime: { value: [4, 4] }, startSpeed: { value: [6, 6] } });
  runtime.replaceBursts([{ time: 0, count: { value: [2, 2] }, cycles: 2, probability: 1 }]);
  assert.equal(runtime.samplers.startSize, size);
  await tick(0);
  const [first, second] = emitter.particles.values();
  assert.notEqual(first.startSize, second.startSize);
  assert.notEqual(first.rotation, second.rotation);
  assert.notEqual(first.startColor, second.startColor);
  assert.equal(first.lifetime, 4);
  runtime.update({ lifetimeVelocity: { speedModifier: { value: [0.5, 0.5] } }, lifetime: { value: [8, 8] } });
  await tick(500);
  assert.equal(first.velocity[1], 3);
  emitter.preview = { lifetime: [2] };
  await tick(1000);
  assert.deepEqual(births(), [0, 0, 1000, 1000]);
  assert.deepEqual([...emitter.particles.values()].map(p => p.lifetime), [4, 4, 2, 2]);
  await emitter.present({ cameraToWorld: matrix.mat4.translation([0, 0, 10]) });
  emitter.preview = undefined;
  assert.equal(runtime.samplers.lifetime(0, forbidden), 8);
  props.resetRuntime();
  assert.equal(runtime.samplers.lifetime(0, forbidden), 30);
});

test('particle material animation follows live assignments, missing bindings and stop', async () => {
  const object = sceneObjectModule.default.fromDescriptor({
    id: 1, name: 'Tint', components: ['Transform', 'ParticleSystem', 'AnimationPlayer'],
  }, new Map([
    ['Transform', {}], ['ParticleSystem', { renderer: { materialId: 1 } }],
    ['AnimationPlayer', { autoplay: 1 }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const target = { component: 'ParticleSystem', property: particleTint, nodeId: null, instancePath: [] };
  const w = [{ time: 0, value: 0.5, interpolation: 'linear' }];
  const clip = { duration: 2, tracks: [{ target, channels: { w } }] };
  const playback = new playbackModule.default(node, { find: () => ({ clip }) });
  playback.seek(0);
  const frame = () => playback.frame(1000, { updateTransforms() {}, particleSystems: new Set() }, async () => {});
  assert.deepEqual([...node.positionPreview.components[particleTint]], [1, 0, 0, 0.5]);
  const tint = node.particleRuntime.material.parameter('tint');
  tint.value = [0, 1, 0, 1];
  playback.seek(0.5);
  assert.deepEqual([...node.positionPreview.components[particleTint]], [0, 1, 0, 0.5]);
  assert.equal(node.positionPreview.materialMasks[particleTint], 8);
  assert.deepEqual([...tint.value], [0, 1, 0, 1]);
  node.particleRuntime.setMaterial(2);
  assert.equal(tint.valid, false);
  await frame();
  assert.deepEqual([...node.positionPreview.components[particleTint]], [2, 0, 0, 0.5]);
  node.particleRuntime.setMaterial(3);
  await frame();
  assert.match(playback.warning, /missing/);
  assert.equal(node.positionPreview, undefined);
  node.particleRuntime.update({ renderer: { materialId: 2 } });
  await frame();
  assert.equal(playback.warning, '');
  assert.equal(object.components.ParticleSystem.renderer.materialId.get(), 1);
  playback.stop();
  assert.equal(node.particleRuntime.settings.renderer.materialId, 1);
});

function presentationEmitter(renderer = {}) {
  const fixture = burstEmitter([{ count: { value: [2, 2] } }], {
    renderer: { enabled: true, ...renderer },
    startRotation: { type: 'Constant', separateAxes: false, values: Array(3).fill({ value: [0, 0] }) },
  });
  fixture.emitter.resetSimulation(load('src/Animation/Simulation.ts').seededRandom(17));
  const camera = { cameraToWorld: matrix.mat4.translation([5, 3, 10]) };
  return { ...fixture, present: () => fixture.emitter.present(camera) };
}

test('steady particle simulation, playback completion and presentation have zero MobX dependencies', async () => {
  const { seededRandom } = load('src/Animation/Simulation.ts');
  const range = { type: 'RandomCurve', curve: [particleCurve(0, 1), particleCurve(1, 0)] };
  const vector = { type: 'RandomCurve', separateAxes: true, values: [range, range, range] };
  const { emitter, props, tick } = burstEmitter([{ cycles: 3, interval: 0.25 }], {
    shape: { type: 'Sphere' }, startSize: vector, gravityModifier: { value: [2, 2] },
    lifetimeVelocity: { enabled: true, speedModifier: range },
    lifetimeRotation: { enabled: true, angularVelocity: vector },
    lifetimeColor: { enabled: true }, lifetimeSize: { enabled: true, size: vector },
    collision: { enabled: true }, renderer: { enabled: true },
  });
  const camera = { cameraToWorld: matrix.mat4.translation([2, 1, 5]) };
  emitter.resetSimulation(seededRandom(35));
  emitter.runtime.emissionRate = 8;
  await tick(0);
  // Resolve resources before tracking. MobX tracks synchronous work only.
  await emitter.present(camera);
  async function dependencies(run) {
    const probe = new mobx.Reaction('particle loop', () => {}, error => { throw error; });
    try {
      let result;
      probe.track(() => { result = run(); });
      await result;
      return (mobx.getDependencyTree(probe).dependencies ?? []).map(entry => entry.name);
    } finally {
      probe.dispose();
    }
  }
  assert.ok((await dependencies(() => props.duration.get())).length, 'Probe must detect an editor property read');
  assert.deepEqual(await dependencies(() => emitter.needsPlayback), []);
  assert.deepEqual(await dependencies(() => tick(500)), []);
  assert.ok(emitter.particles.size > 3);
  assert.deepEqual(await dependencies(() => emitter.present(camera)), []);
  emitter.preview = { emissionRate: [2], gravityModifier: [0] };
  assert.deepEqual(await dependencies(() => tick(750)), []);
  assert.deepEqual(await dependencies(() => emitter.present(camera)), []);
  assert.deepEqual(await dependencies(() => emitter.needsPlayback), []);
});

test('reparenting keeps in-flight loads and commands, permanent removal rejects their late replacements', async t => {
  const graph = new SceneGraph();
  const root = transformNode(1);
  const parent = transformNode(2, { translate: [5, 0, 0] });
  const cubes = [], batches = [];
  t.mock.method(cubeDrawables, 'create', () => {
    const request = Promise.withResolvers();
    cubes.push(request);
    return request.promise;
  });
  t.mock.method(particleBatches, 'prepareBatch', () => {
    const request = Promise.withResolvers();
    batches.push(request);
    return request.promise;
  });
  const actor = transformNode(3, {}, {
    Cube: { materialId: 1 }, Light: {},
    AnimationPlayer: { autoplay: 1 },
    ParticleSystem: { emissions: { rate: 0, bursts: [
      { time: 0, count: { value: [1, 1] }, interval: 1, cycles: 1, probability: 1 },
    ] },
      renderer: { enabled: true, materialId: 1 } },
  });
  root.addNode(parent);
  root.addNode(actor);
  graph.addNode(root.renderNode);
  const clip = { duration: 2, tracks: [bindingTrack('translate', 'x', 2)] };
  const playback = new playbackModule.default(root, { find: () => ({ clip }) });
  playback.seek(1);
  const player = actor.sceneObject.components.AnimationPlayer;
  actor.animationPlayerRuntime.pause();
  const source = playback.sources.get(player);
  const handles = tintHandles(actor);
  const emitter = actor.particleSystem;
  const camera = { cameraToWorld: matrix.mat4.identity() };
  emitter.resetSimulation(load('src/Animation/Simulation.ts').seededRandom(17));
  await emitter.update(0, 0, camera);
  const loading = emitter.present(camera);
  await delay(0);
  assert.equal(batches.length, 1);
  const [particle] = emitter.particles.values();
  const detach = t.mock.method(emitter, 'detachEmitter');
  parent.addNode(actor);
  assert.equal(playback.sources.get(player), source);
  assert.equal(playback.status(player).playing, false);
  assert.equal(actor.transformRuntime.worldMatrix[12], 7);
  assert.equal(detach.mock.callCount(), 0);
  assert.equal(graph.particleSystems.size, 1);
  assert.equal(graph.lights.size, 1);
  assert.equal(root.renderNode.nodes.includes(actor.renderNode), false);
  assert.equal(parent.renderNode.nodes.filter(node => node === actor.renderNode).length, 1);
  assert.equal(cubes.length, 1);
  cubes[0].resolve({});
  batches[0].resolve(() => ({ color: [] }));
  await loading;
  await delay(0);
  assert.ok(actor.cubeDrawable && particle.drawable);
  assert.equal(particle.renderNode.parentNode, emitter.rootNode);
  tintHandles(actor).forEach((handle, i) => assert.equal(handle, handles[i]));

  actor.cubeRuntime.materialId = 2;
  actor.particleRuntime.setMaterial(2);
  await emitter.present(camera);
  await delay(0);
  const replacements = tintHandles(actor);
  assert.ok(handles.every(handle => !handle.valid));
  const resources = emitter.resources;
  const lastBatch = resources.active;
  mobx.runInAction(() => {
    actor.releaseBindings();
    actor.detachSelf();
  });
  cubes[1].resolve({});
  batches[1].resolve(() => ({ color: [] }));
  await delay(0);
  assert.equal(actor.cubeDrawable, undefined);
  assert.ok(lastBatch.drawable.disposed);
  assert.equal(resources.active, undefined, 'Late material replacement revived a disposed batch');
  assert.equal(detach.mock.callCount(), 1);
  assert.equal(emitter.renderNode, null);
  assert.equal(emitter.resources, undefined);
  assert.equal(emitter.rootNode.parentNode, null);
  assert.equal(graph.particleSystems.size, 0);
  assert.equal(graph.lights.size, 0);
  assert.equal(graph.rootRenderNode.nodes.length, 1);
  assert.equal(playback.sources.has(player), false);
  assert.equal(player.runtime.session, undefined);
  assert.ok(replacements.every(handle => !handle.valid));
  assert.deepEqual(tintHandles(actor), [undefined, undefined]);
  playback.stop();
});

test('cached emitter suspension cancels pending batches and reuses completed batches on return', async t => {
  const graph = new SceneGraph();
  const node = new renderNodes.default();
  const { emitter, tick, present } = presentationEmitter();
  node.addComponent(emitter);
  graph.addNode(node);
  const pending = Promise.withResolvers();
  const prepare = t.mock.method(particleBatches, 'prepareBatch');
  prepare.mock.mockImplementationOnce(() => pending.promise);
  await tick(0);
  const initial = present();
  graph.removeNode(node, true);
  pending.resolve(() => ({ color: [] }));
  await initial;
  assert.ok(prepare.mock.calls[0].arguments[0].disposed, 'Abandoned billboard retained');
  assert.equal(emitter.resources.active, undefined);
  assert.equal(graph.rootRenderNode.nodes.length, 0);
  let batch;
  for (let i = 0; i < 3; i++) {
    graph.addNode(node);
    emitter.resetSimulation(load('src/Animation/Simulation.ts').seededRandom(17));
    await tick(0);
    await present();
    batch ??= emitter.presented;
    assert.ok(batch);
    assert.equal(emitter.presented, batch);
    assert.ok(!batch.drawable.disposed);
    assert.equal(prepare.mock.callCount(), 2);
    assert.equal(emitter.rootNode.nodes.length, 2);
    assert.equal(graph.rootRenderNode.nodes.length, 2);
    graph.removeNode(node, true);
    assert.equal(graph.rootRenderNode.nodes.length, 0);
    assert.equal(emitter.particles.size, 0);
  }
  emitter.detachEmitter();
  assert.ok(batch.drawable.disposed);
  assert.equal(emitter.resources, undefined);
});

test('removing and reattaching an emitter releases the old render root and batch', async () => {
  const graph = new SceneGraph();
  const node = new renderNodes.default();
  const { emitter, tick, present } = presentationEmitter();
  node.addComponent(emitter);
  graph.addNode(node);
  await tick(0);
  await present();
  const firstBatch = emitter.presented;
  assert.ok(firstBatch);
  assert.equal(graph.rootRenderNode.nodes.length, 2);
  graph.removeNode(node);
  assert.ok(firstBatch.drawable.disposed);
  assert.equal(graph.particleSystems.size, 0);
  assert.equal(graph.rootRenderNode.nodes.length, 0);
  assert.equal(emitter.rootNode.parentNode, null);
  assert.equal(emitter.particles.size, 0);
  assert.equal(emitter.resources, undefined);
  assert.equal(emitter.presented, undefined);
  graph.addNode(node);
  await tick(1000);
  await present();
  assert.equal(emitter.particles.size, 2);
  assert.notEqual(emitter.presented, firstBatch);
  node.removeComponent(emitter);
  assert.equal(graph.rootRenderNode.nodes.length, 1);
  assert.equal(graph.particleSystems.size, 0);
});

test('paused particles share one batch, resume on enable and refresh live material and alignment', async t => {
  const calls = t.mock.method(particleBatches, 'prepareBatch');
  const { emitter, tick, present } = presentationEmitter();
  await tick(0);
  await present();
  const [a, b] = emitter.particles.values();
  const drawable = a.drawable;
  const viewTransform = [...a.renderNode.transform];
  assert.notEqual(a.drawable, b.drawable);
  assert.equal(a.drawable.drawable, b.drawable.drawable);
  const renderer = patch => emitter.runtime.update({ renderer: patch });
  renderer({ enabled: false });
  await present();
  assert.equal(emitter.rootNode.active, false);
  renderer({ enabled: true, renderAlignment: 'World' });
  await present();
  assert.equal(emitter.rootNode.active, true);
  assert.equal(emitter.rootNode.nodes.length, 2);
  assert.equal(a.renderNode.components.has(drawable), true);
  assert.deepEqual([...a.renderNode.transform], [...matrix.mat4.identity()]);
  renderer({ renderAlignment: 'Local' });
  emitter.renderNode.transform = matrix.mat4.rotationX(0.4);
  await present();
  assert.ok(Math.abs(a.renderNode.transform[6] - Math.sin(0.4)) < 1e-6);
  renderer({ renderAlignment: 'View', mode: 'Vertical Billboard' });
  await present();
  assert.notDeepEqual([...a.renderNode.transform], viewTransform);
  assert.deepEqual([...a.renderNode.transform.slice(4, 7)], [0, 1, 0]);
  renderer({ mode: 'Horizontal Billboard' });
  await present();
  assert.deepEqual([...a.renderNode.transform.slice(8, 11)], [0, 1, 0]);
  a.velocity.set([0, 3, 0, 0]);
  renderer({ mode: 'Stretched Billboard' });
  await present();
  assert.deepEqual([...a.renderNode.transform.slice(4, 7)], [0, 3, 0]);
  assert.equal(a.drawable, drawable);
  assert.equal(calls.mock.callCount(), 1);
  emitter.runtime.setMaterial(9);
  await present();
  await present();
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(a.drawable.materialId, 9);
  assert.equal(a.drawable.drawable, drawable.drawable);
  assert.equal(b.drawable.materialId, 9);
  assert.equal(a.renderNode.components.size, 1);
  assert.equal(drawable.renderNode, null);
  assert.equal(a.lastUpdateTime, 0);
});

test('mesh replacements ignore stale requests, retain valid geometry and allow explicit retries', async t => {
  const requests = [];
  t.mock.method(particleModels, 'getModel', id => {
    const deferred = Promise.withResolvers();
    requests.push({ id, ...deferred });
    return deferred.promise;
  });
  const model = id => ({ components: [{ drawable: new ParticleMesh(id) }], nodes: [] });
  const { emitter, props, tick, present } = presentationEmitter();
  await tick(0);
  await present();
  const [p, q] = emitter.particles.values();
  const original = p.drawable;
  emitter.runtime.update({ renderer: { mode: 'Mesh', meshId: 7 } });
  await present();
  assert.equal(p.drawable, original);
  assert.ok(!original.drawable.disposed);
  emitter.runtime.setMesh(8);
  await present();
  requests[1].resolve(model(8));
  await delay(0);
  await present();
  assert.ok(original.drawable.disposed);
  const prior = p.drawable.drawable;
  assert.equal(prior.id, 8);
  assert.equal(q.drawable.drawable, p.drawable.drawable);
  requests[0].reject(new Error('stale'));
  await delay(0);
  assert.equal(props.renderer.meshLoadError, undefined);
  emitter.runtime.setMesh(9);
  await present();
  requests[2].resolve(undefined);
  await delay(0);
  await present();
  assert.match(props.renderer.meshLoadError, /no usable mesh/);
  assert.equal(requests.length, 3);
  assert.equal(p.drawable.drawable.id, 8);
  emitter.runtime.setMesh(9);
  await present();
  assert.equal(props.renderer.meshLoadError, undefined);
  requests[3].resolve(model(9));
  await delay(0);
  assert.ok(!prior.disposed);
  await present();
  assert.ok(prior.disposed);
  const current = p.drawable.drawable;
  assert.equal(current.id, 9);
  emitter.runtime.setMesh();
  await present();
  assert.equal(emitter.rootNode.active, false);
  assert.ok(!current.disposed);
  emitter.detachEmitter();
  assert.ok(current.disposed);
});

test('authored mesh retry and silent replacements refresh a paused emitter', async t => {
  let failed = false;
  const requests = t.mock.method(particleModels, 'getModel', async id => {
    if (!failed) { failed = true; return undefined; }
    return { nodes: [], components: [{ drawable: new ParticleMesh(id) }] };
  });
  const { emitter, props, tick, present } = presentationEmitter({ mode: 'Mesh', meshId: 17 });
  const { renderer } = props;
  await tick(0);
  await present();
  assert.match(renderer.meshLoadError, /no usable mesh/);
  await present();
  assert.equal(requests.mock.callCount(), 1);
  renderer.retryAssets();
  await present();
  const [p] = emitter.particles.values();
  assert.equal(p.drawable.drawable.id, 17);
  assert.equal(renderer.meshLoadError, undefined);
  renderer.meshId.replace(18, false);
  await present();
  await delay(0);
  await present();
  assert.equal(p.drawable.drawable.id, 18);
  assert.equal(p.lastUpdateTime, 0);
});

test('failed material replacements retry only on demand and obsolete loads cannot overwrite a newer batch', async t => {
  const { emitter, props, tick, present } = presentationEmitter({ materialId: 1 });
  await tick(0);
  await present();
  const [p] = emitter.particles.values();
  const requests = [];
  t.mock.method(particleBatches, 'prepareBatch', (drawable, materialId) => {
    const deferred = Promise.withResolvers();
    requests.push({ ...deferred, create: () => ({ color: [], drawable, materialId }) });
    return deferred.promise;
  });
  emitter.runtime.setMaterial(2);
  await present();
  emitter.runtime.setMaterial(3);
  await present();
  requests[1].reject(new Error('bad material'));
  await delay(0);
  await present();
  assert.equal(requests.length, 2);
  assert.equal(p.drawable.materialId, 1);
  assert.equal(p.drawable.materialRuntime, undefined);
  assert.match(props.renderer.materialLoadError, /bad material/);
  emitter.runtime.setMaterial(3);
  await present();
  requests[2].resolve(requests[2].create);
  await delay(0);
  await present();
  assert.equal(p.drawable.materialId, 3);
  assert.equal(p.drawable.materialRuntime, emitter.runtime.material);
  requests[0].resolve(requests[0].create);
  await delay(0);
  await present();
  assert.equal(p.drawable.materialId, 3);
  assert.equal(props.renderer.materialLoadError, undefined);
});

test('pending particle loads never attach after expiry, disable or emitter removal', async t => {
  const requests = [];
  t.mock.method(particleBatches, 'prepareBatch', () => {
    const deferred = Promise.withResolvers();
    requests.push(deferred);
    return deferred.promise;
  });
  for (const action of ['expire', 'disable', 'detach']) {
    const { emitter, tick, present } = presentationEmitter();
    await tick(0);
    const [p] = emitter.particles.values();
    const loading = present();
    if (action === 'expire') await tick(31000);
    if (action === 'disable') emitter.runtime.update({ renderer: { enabled: false } });
    if (action === 'detach') emitter.detachEmitter();
    requests.at(-1).resolve(() => ({ color: [] }));
    await loading;
    assert.equal(p.renderNode, null);
    assert.equal(emitter.rootNode.nodes.length, 0);
  }
});

test('Lifetime samples normalized birth time after start delay and on each loop', async () => {
  const { emitter, tick } = burstEmitter([{ time: 1 }], {
    duration: 2, startDelay: 0.25, loop: true,
    lifetime: { type: 'Curve', curve: [particleCurve(0, 1)], curveRange: [2, 10] },
  });
  await tick(0);
  await tick(3500);
  assert.deepEqual([...emitter.particles.values()].map(p => [p.startTime, p.lifetime]), [[1250, 6], [3250, 6]]);
});

test('random curve interpolation samples both curves and respects shared and separate axes', () => {
  const { seededRandom } = load('src/Animation/Simulation.ts');
  const axis = { curve: [particleCurve(0, 0.5), particleCurve(1, 0.5)], curveRange: [2, 10] };
  const scalar = new psValue.default({ type: 'RandomCurve', ...axis });
  const random = seededRandom(7);
  const expected = seededRandom(7);
  assert.equal(samplers.prepareScalar(scalar.toDescriptor(false))(0.5, random), 4 + 4 * expected());
  assert.equal(samplers.prepareScalar(scalar.toDescriptor(false))(1, random), 6);
  expected();
  const vector = new PSValue3D({
    type: 'RandomCurve', separateAxes: false,
    values: [axis, { ...axis, curveRange: [0, 8] }, { ...axis, curveRange: [10, 2] }],
  });
  const shared = 4 + 4 * expected();
  assert.deepEqual([...sampleVector(vector, 0.5, random)], [shared, shared, shared]);
  vector.separateAxes = { value: true };
  assert.deepEqual([...sampleVector(vector, 0.5, random)], [4 + 4 * expected(), 2 + 4 * expected(), 8 - 4 * expected()]);
  assert.equal(random(), expected());
});

test('random Lifetime and start size reproduce seeded values after seeking backward', async () => {
  const { Simulation, seededRandom } = load('src/Animation/Simulation.ts');
  const axis = { curve: [particleCurve(0, 0), particleCurve(1, 1)], curveRange: [2, 10] };
  const { emitter, tick } = burstEmitter([{ cycles: 3, interval: 0.5 }], {
    lifetime: { type: 'RandomCurve', ...axis },
    startSize: { type: 'RandomCurve', separateAxes: true, values: [axis, axis, axis] },
  });
  const simulation = new Simulation();
  async function snapshot(time) {
    await simulation.advance(time, () => emitter.resetSimulation(seededRandom(12)), t => tick(t * 1000));
    return [...emitter.particles.values()].map(p => [p.lifetime, ...p.startSize]);
  }
  const random = seededRandom(12);
  const forward = await snapshot(1);
  assert.equal(forward.length, 3);
  // Cubic evaluation of a flat curve can differ from its ideal value by a few ulps.
  for (const row of forward) {
    for (const value of row) assert.ok(Math.abs(value - (2 + 8 * random())) < 1e-12);
  }
  await snapshot(0.25);
  assert.deepEqual(await snapshot(1), forward);
});

test('burst counts sample each scheduled age, round half up and restart each period', async () => {
  const count = { type: 'Curve', curve: [particleCurve(0, 1)], curveRange: [1, 5] };
  const { tick, births } = burstEmitter([{ count, cycles: 2, interval: 1 }], {
    duration: 2, loop: true, startDelay: 0.25,
  });
  await tick(0);
  await tick(3300);
  assert.deepEqual(births(), [250, 1250, 1250, 1250, 2250, 3250, 3250, 3250]);
  const fractional = burstEmitter([
    { count: { value: [0, 0] } },
    { time: 0.1, count: { value: [2.1, 2.1] } },
    { time: 0.2, count: { type: 'Curve', curve: [particleCurve(0, 0)], curveRange: [1.5, 3] } },
    { time: 0.3, count: { type: 'Random', value: [1.1, 1.3] } },
    { time: 0.4, count: { value: [5, 5] } },
  ], { maxPoints: 6 });
  await fractional.tick(0);
  await fractional.tick(500);
  assert.deepEqual(fractional.births(), [100, 100, 200, 200, 300, 400]);
});

test('emitter timing uses live duration and loop while delay applies on reinitialization', async () => {
  const { emitter, props, tick, births } = burstEmitter([{}], { duration: 2, startDelay: 0.25, loop: true });
  const forbidden = () => { throw new Error('Read an authored emitter setting'); };
  for (const field of ['duration', 'loop', 'startDelay', 'maxPoints', 'space']) props[field].get = forbidden;
  props.shape.enabled.get = props.shape.type.get = forbidden;
  await tick(0);
  emitter.runtime.update({ startDelay: 1, duration: 0.5 });
  await tick(750);
  assert.deepEqual(births(), [250, 750]);
  emitter.runtime.update({ loop: false });
  await tick(1600);
  assert.deepEqual(births(), [250, 750]);
  emitter.removeParticles();
  assert.equal(emitter.needsPlayback, false);
  emitter.runtime.update({ duration: 2 });
  assert.equal(emitter.needsPlayback, true);
  emitter.runtime.replaceBursts([
    { time: 0.5, cycles: 1, probability: 1 }, { time: 1.5, cycles: 1, probability: 1 },
  ]);
  await tick(1800);
  assert.deepEqual(births(), [1750]);
  emitter.runtime.update({ loop: true });
  await tick(2800);
  assert.deepEqual(births(), [1750, 2750]);
  emitter.resetSimulation();
  await tick(0);
  await tick(1499);
  assert.deepEqual(births(), []);
  await tick(1500);
  assert.deepEqual(births(), [1500]);
});

test('live capacity reductions retain particles and skip missed continuous and burst births', async () => {
  const { emitter, tick, births } = burstEmitter([], {
    maxPoints: 4, lifetime: { value: [1, 1] },
    emissions: { rate: 4, bursts: [{ time: 0.8, cycles: 1, probability: 1 }] },
  });
  await tick(0);
  await tick(500);
  assert.deepEqual(births(), [0, 250, 500]);
  emitter.runtime.update({ maxPoints: 1 });
  await tick(900);
  assert.deepEqual(births(), [0, 250, 500]);
  await tick(1300);
  assert.deepEqual(births(), [500]);
  emitter.runtime.update({ maxPoints: 0 });
  await tick(1600);
  assert.deepEqual(births(), []);
  emitter.runtime.update({ maxPoints: 2 });
  await tick(1800);
  assert.deepEqual(births(), [1750]);
});

test('switching simulation space preserves world positions and applies shape edits to later births', async () => {
  const { emitter, tick } = burstEmitter([{ cycles: 2, interval: 1 }], { space: 'Local' });
  const worldX = p => matrix.vec4.transformMat4(p.position, emitter.rootNode.transform)[0];
  emitter.renderNode.transform[12] = 10;
  await tick(0);
  const first = emitter.particles.values().next().value;
  assert.equal(worldX(first), 10);
  emitter.runtime.update({ space: 'World', shape: { enabled: true, type: 'Cone', cone: { angle: 0, originRadius: 0 } } });
  await tick(250);
  assert.equal(worldX(first), 10);
  emitter.renderNode.transform[12] = 20;
  await tick(1000);
  const second = [...emitter.particles.values()][1];
  assert.equal(worldX(first), 10);
  assert.equal(worldX(second), 20);
  assert.equal(first.velocity[1], 0);
  assert.equal(second.velocity[1], 1);
  emitter.runtime.update({ space: 'Local' });
  await tick(1250);
  assert.equal(worldX(first), 10);
  assert.equal(worldX(second), 20);
  emitter.renderNode.transform[12] = 23;
  await tick(1500);
  assert.equal(worldX(first), 13);
  assert.equal(worldX(second), 23);
});

test('prepared cone and spherical emitters preserve geometry, draws and replay', () => {
  const { seededRandom } = load('src/Animation/Simulation.ts');
  const { vec4, mat4 } = matrix;
  for (const type of ['Cone', 'Sphere', 'Hemisphere']) {
    const shape = particleSchema.particleProperties.decode({ shape: {
      type, cone: { angle: 41, originRadius: 2 }, sphere: { radius: 4 }, hemisphere: { radius: 3 },
    } }).shape;
    const sample = emitterModule.prepareShape(shape);
    const actual = seededRandom(14);
    const reference = seededRandom(14);
    for (let i = 0; i < 64; i++) {
      const p = vec4.create();
      const d = vec4.create();
      sample(actual, p, d);
      let origin;
      let direction;
      if (type === 'Cone') {
        const rotation = mat4.rotationY(reference() * 360 * Math.PI / 180);
        const base = mat4.translate(rotation, [0, 0, 2]);
        origin = vec4.transformMat4([0, 0, 0, 1], base);
        const tip = vec4.transformMat4([0, 1, 0, 1], mat4.rotateX(base, 41 * Math.PI / 180));
        direction = vec4.normalize(vec4.subtract(tip, origin));
      } else {
        const theta = reference() * 2 * Math.PI;
        const phi = Math.acos(2 * reference() - 1);
        const radius = type === 'Sphere' ? 4 : 3;
        const y = Math.sin(phi) * Math.sin(theta);
        origin = vec4.create(Math.sin(phi) * Math.cos(theta) * radius,
          (type === 'Sphere' ? y : Math.abs(y)) * radius, Math.cos(phi) * radius, 1);
        direction = vec4.normalize(vec4.subtract(origin, [0, 0, 0, 1]));
      }
      assert.deepEqual([...p], [...origin]);
      assert.ok(d.every((value, index) => Math.abs(value - direction[index]) < 1e-6));
    }
    assert.equal(actual(), reference());
  }
});

test('continuous emission stops at capacity and when timestamps cannot advance', async () => {
  const { emitter, tick, births } = burstEmitter([], {
    emissions: { rate: Number.MAX_VALUE }, maxPoints: 2,
  });
  await tick(1000);
  await tick(2000);
  assert.deepEqual(births(), [1000]);
  emitter.runtime.emissionRate = Number.MAX_VALUE;
  await tick(3000);
  assert.deepEqual(births(), [1000, 3000]);
  const dense = burstEmitter([], { emissions: { rate: 1e12 }, maxPoints: 2 });
  await dense.tick(0);
  await dense.tick(1000);
  assert.deepEqual(dense.births(), [0, 1e-9]);
  const tiny = burstEmitter([], { emissions: { rate: Number.MIN_VALUE } });
  await tiny.tick(0);
  await tiny.tick(10);
  assert.deepEqual(tiny.births(), [0]);
});

test('Box spawns throughout a centered unit volume with local +Y motion and repeatable seeds', () => {
  const { seededRandom } = load('src/Animation/Simulation.ts');
  const box = emitterModule.prepareShape(particleSchema.particleProperties.decode({ shape: { type: 'Box' } }).shape);
  const sample = seed => {
    const random = seededRandom(seed);
    return Array.from({ length: 32 }, () => {
      const p = matrix.vec4.create();
      const d = matrix.vec4.create();
      box(random, p, d);
      assert.deepEqual([...d], [0, 1, 0, 0]);
      assert.equal(p[3], 1);
      assert.ok(p.slice(0, 3).every(v => Math.abs(v) <= 0.5));
      return [...p];
    });
  };
  const points = sample(42);
  assert.deepEqual(points, sample(42));
  assert.notDeepEqual(points, sample(43));
  for (let i = 0; i < 3; i++) assert.ok(points.some(p => p[i] > 0) && points.some(p => p[i] < 0));
});

test('Speed Modifier scales physical velocity once at any step size and recovers from zero', async () => {
  async function run(speedModifier, steps) {
    const { emitter, tick } = burstEmitter([{}], {
      shape: { type: 'Box' }, startSpeed: { value: [8, 8] }, lifetime: { value: [2, 2] },
      lifetimeVelocity: { enabled: true, speedModifier },
    });
    await tick(0);
    const p = emitter.particles.values().next().value;
    const start = p.position[1];
    for (let i = 1; i <= steps; i++) await tick(1000 * i / steps);
    return [p.velocity[1], p.position[1] - start];
  }
  for (const steps of [1, 10, 60]) {
    const [speed, distance] = await run({ value: [0.5, 0.5] }, steps);
    assert.equal(speed, 4);
    assert.ok(Math.abs(distance - 4) < 0.00001);
    const [animated] = await run({ type: 'Curve', curve: [particleCurve(0, 1)], curveRange: [0, 2] }, steps);
    assert.equal(animated, 8);
  }
});

test('live lifetime toggles preserve momentum, accumulated rotation and animated gravity precedence', async () => {
  const { emitter, tick, births } = burstEmitter([{}], {
    shape: { type: 'Box' }, startSpeed: { value: [8, 8] },
  });
  emitter.resetSimulation(load('src/Animation/Simulation.ts').seededRandom(21));
  await tick(0);
  const p = emitter.particles.values().next().value;
  const initial = p.rotation[0];
  const { runtime } = emitter;
  const angularVelocity = { type: 'Constant', separateAxes: false, values: Array(3).fill({ value: [12, 12] }) };
  runtime.update({
    lifetimeVelocity: { enabled: true, speedModifier: { value: [0, 0] } },
    lifetimeRotation: { enabled: true, angularVelocity }, gravityModifier: { value: [1, 1] },
  });
  emitter.preview = { gravityModifier: [0] };
  await tick(500);
  assert.equal(p.rotation[0], initial + 6);
  assert.equal(p.velocity[1], 0);
  assert.equal(p.baseVelocity[1], 8);
  emitter.preview = undefined;
  await tick(1000);
  assert.equal(p.velocity[1], 0);
  const physical = Math.fround(8 - 9.81 * 0.5);
  assert.equal(p.baseVelocity[1], physical);
  runtime.update({
    lifetimeVelocity: { enabled: false }, lifetimeRotation: { enabled: false }, gravityModifier: { value: [0, 0] },
  });
  await tick(1500);
  assert.equal(p.velocity[1], physical);
  assert.equal(p.baseVelocity, undefined);
  assert.equal(p.rotation[0], initial + 12);
  runtime.update({ lifetimeRotation: { enabled: true } });
  await tick(1750);
  assert.equal(p.rotation[0], initial + 15);
  assert.deepEqual(births(), [0]);
});

test('live collision settings use birth size and retain post-impact velocity when speed scaling stops', async () => {
  const vector = n => ({ type: 'Constant', separateAxes: false, values: Array(3).fill({ value: [n, n] }) });
  const { emitter, tick } = burstEmitter([{}], {
    startSize: vector(2), lifetimeSize: { enabled: true, size: vector(5) },
  });
  emitter.resetSimulation(load('src/Animation/Simulation.ts').seededRandom(9));
  await tick(0);
  const p = emitter.particles.values().next().value;
  p.position.set([0, 2, 0, 1]);
  p.velocity.set([4, -4, 0, 0]);
  emitter.runtime.update({ startSize: vector(8), lifetimeVelocity: { enabled: true, speedModifier: { value: [0.5, 0.5] } } });
  await tick(250);
  assert.equal(p.position[1], 1.5);
  emitter.runtime.update({ collision: { enabled: true, bounce: 0.5, dampen: 0.25 } });
  await tick(500);
  assert.equal(p.position[1], 1);
  assert.deepEqual([...p.velocity], [1.5, 0.75, 0, 0]);
  emitter.runtime.update({ lifetimeVelocity: { enabled: false } });
  await tick(750);
  assert.deepEqual([...p.velocity], [3, 1.5, 0, 0]);
  assert.equal(p.position[1], 1.375);
  emitter.runtime.update({ collision: { bounce: 1, dampen: 0 } });
  p.velocity[1] = -1.5;
  await tick(1000);
  assert.deepEqual([...p.velocity], [3, 1.5, 0, 0]);
  emitter.runtime.update({ collision: { enabled: false } });
  p.velocity[1] = -1.5;
  await tick(1250);
  assert.equal(p.position[1], 0.625);
});

test('paused presentation applies and removes live size and color independently of simulation', async () => {
  const { emitter, tick } = burstEmitter([{}], { renderer: { enabled: true } });
  emitter.resetSimulation(load('src/Animation/Simulation.ts').seededRandom(3));
  await tick(0);
  const p = emitter.particles.values().next().value;
  const camera = { cameraToWorld: matrix.mat4.translation([0, 0, 10]) };
  const scale = () => Math.hypot(...p.renderNode.transform.slice(0, 3));
  const tint = [0.25, 0.5, 0.75, 0.5];
  const { runtime } = emitter;
  runtime.update({
    lifetimeSize: { enabled: true, size: { type: 'Constant', separateAxes: false, values: Array(3).fill({ value: [3, 3] }) } },
    lifetimeColor: { enabled: true, color: { ...runtime.settings.startColor, color: [tint, tint] } },
  });
  await emitter.present(camera);
  assert.ok(Math.abs(scale() - 3) < 1e-5);
  assert.deepEqual([...p.drawable.color], tint);
  runtime.update({ lifetimeColor: { enabled: false } });
  await emitter.present(camera);
  assert.deepEqual([...p.drawable.color], [...p.startColor]);
  assert.ok(Math.abs(scale() - 3) < 1e-5);
  runtime.update({ lifetimeSize: { enabled: false } });
  await emitter.present(camera);
  assert.ok(Math.abs(scale() - 1) < 1e-5);
  assert.equal(p.lastUpdateTime, 0);
});

test('ground impacts use the remaining time, largest starting axis and persistent bounce', async () => {
  async function impact(size, times, height = 1.5, vy = -2) {
    const { emitter, tick } = burstEmitter([{}], {
      startSize: { type: 'Constant', separateAxes: true, values: size.map(v => ({ value: [v, v] })) },
      collision: { enabled: true, bounce: 0.5, dampen: 0.25 },
      lifetimeVelocity: { enabled: true, speedModifier: { value: [0.5, 0.5] } },
    });
    await tick(0);
    const p = emitter.particles.values().next().value;
    assert.equal(p.collisionRadius, 1);
    p.position.set([0, height, 0, 1]);
    p.baseVelocity.set([4, vy * 2, 0, 0]);
    for (const time of times) await tick(time);
    return [p.position[0], p.position[1], p.velocity[0], p.velocity[1]];
  }
  for (const size of [[2, 1, 1], [1, 2, 1], [1, 1, 2], [2, 2, 2], [-2, 1, 1]]) {
    const result = await impact(size, [1000]);
    assert.deepEqual(result, [1.625, 1.5625, 1.5, 0.75]);
    assert.deepEqual(await impact(size, [250, 1000]), result);
  }
  assert.deepEqual(await impact([2, 2, 2], [250]), [0.5, 1, 1.5, 0.75]);
  assert.deepEqual(await impact([2, 2, 2], [1000], 1, 0), [2, 1, 2, 0]);
  for (const height of [1, 0.75]) {
    assert.deepEqual(await impact([2, 2, 2], [1000], height), [1.5, 1.75, 1.5, 0.75]);
  }
});

test('lifetime randomness stays per particle and axis across frames, presentation and backward seeks', async () => {
  const { Simulation, seededRandom } = load('src/Animation/Simulation.ts');
  const range = { value: [0.25, 1] };
  const vector = { type: 'Random', separateAxes: true, values: [range, range, range] };
  const { emitter, tick } = burstEmitter([{ count: { value: [2, 2] } }], {
    shape: { type: 'Box' }, renderer: { enabled: true },
    startRotation: { type: 'Constant', separateAxes: false, values: Array(3).fill({ value: [0, 0] }) },
    lifetimeVelocity: { enabled: true, speedModifier: { type: 'Random', ...range } },
    lifetimeRotation: { enabled: true, angularVelocity: vector },
    lifetimeSize: { enabled: true, size: vector },
    lifetimeColor: { enabled: true, color: { type: 'Random', color: [[0, 0, 0, 1], [1, 1, 1, 1]] } },
  });
  const simulation = new Simulation();
  const camera = { cameraToWorld: matrix.mat4.translation([0, 0, 10]) };
  async function snapshot(time) {
    await simulation.advance(time, () => emitter.resetSimulation(seededRandom(11)), seconds => tick(seconds * 1000));
    await emitter.present(camera);
    return [...emitter.particles.values()].map(p => {
      const m = p.renderNode.transform;
      return [p.velocity[1], ...p.drawable.color, ...p.rotation.map(v => v / time),
        ...[0, 4, 8].map(i => Math.hypot(m[i], m[i + 1], m[i + 2]))].map(v => +v.toFixed(5));
    });
  }
  const first = await snapshot(0.5);
  assert.notDeepEqual(first[0], first[1]);
  assert.notEqual(first[0][5], first[0][6]);
  assert.deepEqual(await snapshot(1), first);
  assert.deepEqual(await snapshot(0.5), first);
});

test('burst cycles start at the delayed time and include each scheduled tick exactly once', async () => {
  const { tick, births } = burstEmitter([{ time: 2 }, { time: 1.5, cycles: 3, interval: 1 }]);
  await tick(0);
  await tick(1499);
  assert.deepEqual(births(), []);
  await tick(1500);
  await tick(1500);
  assert.deepEqual(births(), [1500]);
  await tick(2000);
  assert.deepEqual(births(), [1500, 2000]);
  await tick(8000);
  assert.deepEqual(births(), [1500, 2000, 2500, 3500]);
});

test('zero cycles repeat within each period and restart at loop boundaries', async () => {
  const { tick, births } = burstEmitter([
    { time: 0, cycles: 0, interval: 0.5 }, { time: 1 }, { time: 0.75, cycles: 3, interval: 0.25 },
  ], { duration: 1, startDelay: 0.25, loop: true });
  await tick(0);
  await tick(249);
  assert.deepEqual(births(), []);
  await tick(250);
  await tick(1250);
  assert.deepEqual(births(), [250, 750, 1000, 1250]);
  await tick(3500);
  assert.deepEqual(births(), [250, 750, 1000, 1250, 1750, 2000, 2250, 2750, 3000, 3250]);
});

test('invalid burst fields are rejected by the Inspector rules and skipped alongside valid rows', async () => {
  const invalid = {
    time: [-1, Infinity, NaN], cycles: [-1, 0.5, Infinity, NaN],
    interval: [0, -1, Infinity, NaN], probability: [-0.1, 1.1, Infinity, NaN],
  };
  const rows = [];
  for (const [key, values] of Object.entries(invalid)) {
    for (const value of values) {
      assert.equal(particleTypes.burstValidators[key](value), false);
      rows.push({ [key]: value });
    }
  }
  const { tick, births } = burstEmitter([...rows, { time: 0.5, interval: undefined }]);
  await tick(0);
  await tick(1500);
  assert.deepEqual(births(), [500]);
});

test('extreme burst intervals cannot stall later rows or exceed particle capacity', async () => {
  const { tick, births } = burstEmitter([
    { time: 0.1, interval: Number.MIN_VALUE, cycles: 0 },
    { time: 0.2, interval: 0.1, cycles: 0 },
  ], { maxPoints: 3 });
  await tick(0);
  await tick(1000);
  assert.deepEqual(births(), [100, 200, 300]);
});

test('burst probability is sampled once per cycle and replayed after a backward seek', async () => {
  const { Simulation, seededRandom } = load('src/Animation/Simulation.ts');
  const { emitter, tick, births } = burstEmitter([
    { time: 0, probability: 0 }, { time: 0, probability: 1 },
    { time: 0.1, cycles: 10, interval: 0.1, probability: 0.5, count: { value: [2, 2] } },
  ]);
  const simulation = new Simulation();
  const random = seededRandom(17);
  const expected = [0];
  for (let i = 1; i <= 10; i++) if (random() < 0.5) expected.push(i * 100, i * 100);
  const seek = async seconds => {
    await simulation.advance(seconds, () => emitter.resetSimulation(seededRandom(17)), t => tick(t * 1000));
    return births();
  };
  assert.deepEqual(await seek(1), expected);
  await seek(0.3);
  assert.deepEqual(await seek(1), expected);
});

test('disabled emissions skip bursts and continuous births while live particles age', async () => {
  const props = sceneObjectModule.default.fromDescriptor({ id: 1, components: ['ParticleSystem'], name: 'Emitter' }, new Map([
    ['ParticleSystem', {
      emissions: { enabled: false, rate: 2, bursts: [
        { time: 0.25, count: { value: [2, 2] }, cycles: 3, interval: 0.5, probability: 1 },
      ] },
      lifetime: { value: [1, 1] }, shape: { enabled: false }, renderer: { enabled: false },
    }],
  ])).components.ParticleSystem;
  const system = new ParticleSystem(props.emissions.runtime);
  system.renderNode = { active: true, transform: require('wgpu-matrix').mat4.identity() };
  const times = () => [...system.particles.values()].map(p => p.startTime);
  const tick = time => system.update(time, 0, {});
  props.emissions.enabled.get = () => { throw new Error('Read authored enabled flag during simulation'); };
  await tick(0);
  await tick(600);
  assert.deepEqual(times(), []);
  assert.equal(system.needsPlayback, false);
  props.emissions.enabled.set(true, true);
  await tick(800);
  assert.deepEqual(times(), [750, 750]);
  await tick(1000);
  assert.deepEqual(times(), [750, 750, 1000]);
  system.preview = { emissionRate: [4] };
  await tick(1200);
  props.emissions.enabled.replace(false);
  await tick(1500);
  assert.deepEqual(times(), [750, 750, 1000]);
  assert.equal(system.needsPlayback, true);
  await tick(2100);
  assert.deepEqual(times(), []);
  assert.equal(system.needsPlayback, false);
  props.emissions.update({ enabled: true });
  await tick(2200);
  assert.deepEqual(times(), []);
  await tick(2350);
  assert.deepEqual(times(), [2350]);
});

test('particle replay reconstructs seeded sphere emissions, positions and velocities after a backward seek', async () => {
  const matrix = require('wgpu-matrix');
  const { Simulation, seededRandom } = load('src/Animation/Simulation.ts');
  const props = sceneObjectModule.default.fromDescriptor({ id: 1, components: ['ParticleSystem'], name: 'Emitter' }, new Map([
    ['ParticleSystem', { shape: { type: 'Sphere' }, collision: { enabled: false } }],
  ])).components.ParticleSystem;
  const emitter = new ParticleSystem(props.emissions.runtime);
  emitter.renderNode = { active: true, transform: matrix.mat4.identity() };
  const simulation = new Simulation();
  async function snapshot(time) {
    await simulation.advance(time, () => emitter.resetSimulation(seededRandom(3)), async (seconds, delta) => {
      emitter.preview = { emissionRate: [4 + seconds * 6], gravityModifier: [seconds] };
      await emitter.update(seconds * 1000, delta, {});
    });
    return [...emitter.particles.values()].map(p => [p.startTime, ...p.position, ...p.velocity]);
  }
  const forward = await snapshot(1);
  assert.ok(forward.length > 3 && forward.flat().every(Number.isFinite));
  await snapshot(0.2);
  await snapshot(0.75);
  assert.deepEqual(await snapshot(1), forward);
  assert.equal(emitter.needsPlayback, true);
  emitter.preview = { particleEnabled: [0] };
  assert.equal(emitter.needsPlayback, false);
});

test('animated particle rate carries fractional emissions across changes and respects capacity', async () => {
  const system = new ParticleSystem(new Emissions().runtime);
  system.runtime.update({ maxPoints: 3 });
  const births = [];
  system.emitOne = time => {
    births.push(time);
    system.particles.set(time, {});
  };
  async function tick(time, rate) {
    system.preview = { emissionRate: [rate] };
    await system.emit(time, system.runtime.emitter);
    system.lastTime = time;
  }
  await tick(250, 2);
  await tick(500, 0);
  assert.deepEqual(births, []);
  await tick(750, 4);
  assert.deepEqual(births, [625]);
  await tick(1000, 6);
  assert.equal(births.length, 3);
  await tick(1200, 5000);
  assert.equal(births.length, 3);
});

test('light uploads coalesce live changes per view and refresh replacement GPU buffers', () => {
  // webgpu-utils also inspects entry points when parsing the light struct in Node.
  const stages = globalThis.GPUShaderStage;
  let LightBuffer;
  try {
    globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
    LightBuffer = load('src/Renderer/LightBuffer.ts', {
      'webgpu-utils': require('webgpu-utils'),
      './shaders/lights': load('src/Renderer/shaders/lights.ts'),
    }).default;
  } finally {
    if (!stages) delete globalThis.GPUShaderStage;
  }
  const view = new LightBuffer();
  const second = new LightBuffer();
  const light = new LightProps().runtime;
  const target = {};
  const writes = [];
  const queue = { writeBuffer(buffer, offset, data) {
    assert.equal(offset, 0);
    writes.push({ buffer, bytes: new Uint8Array(data).slice() });
  } };
  function draw(current, buffer, slot = -1) {
    current.structure.set({
      numPointLights: 1,
      pointLights: [{ color: light.color, shadowSlot: slot, shadowDistance: light.pointShadowDistance }],
    });
    current.upload(queue, buffer);
  }
  draw(view, target);
  draw(view, target);
  assert.equal(writes.length, 1);
  light.color[0] = 0.7;
  light.color[0] = 0.5;
  draw(view, target);
  assert.equal(writes.length, 2);
  assert.notDeepEqual(writes[0].bytes, writes[1].bytes);
  draw(view, target, 0);
  assert.equal(writes.length, 3);
  const replacement = {};
  draw(view, replacement, 0);
  assert.equal(writes[3].buffer, replacement);
  draw(second, {});
  draw(view, replacement, 0);
  assert.equal(writes.length, 5);
});

test('component preview affects only the local renderer and restores the authored light and hierarchy', () => {
  function create(id) {
    const object = HeadlessSceneObject.fromDescriptor({ id, name: 'Spot' }, new Map([
      ['Transform', {}], ['Light', { lightType: 'spot', color: [1, 2, 3, 0.7] }],
    ]));
    return new SceneNode.default(id, 1, object, {});
  }
  const first = create(1);
  const child = create(2);
  first.addNode(child);
  const authored = first.sceneObject.components.Light;
  const before = JSON.stringify(authored.toDescriptor());
  const light = [...first.renderNode.components][0];
  first.setPositionPreview({ position: [0, 0, 0], components: {
    intensity: [2], color: [0.25, 0.5, 1], spotRange: [12], spotOuterAngle: [20], spotInnerAngle: [40],
    lightEnabled: [0],
  } });
  assert.equal(light.enabled, false);
  assert.equal(child.active, true);
  assert.deepEqual([...light.props.color], [0.5, 1, 2, 0.7]);
  assert.equal(light.props.spotRange, 12);
  assert.equal(light.props.spotInnerAngle, 20);
  assert.equal(light.props.lightType, 'spot');
  const sample = light.props;
  const rgba = sample.color;
  first.setPositionPreview({ position: [0, 0, 0], components: { enabled: [0] } });
  assert.equal(light.props, sample);
  assert.equal(light.props.color, rgba);
  assert.deepEqual([...rgba], [...authored.color]);
  assert.equal(light.props.spotRange, authored.spotRange);
  first.lightRuntime.spotRange = 21;
  first.lightRuntime.spotCastShadows = true;
  assert.equal(light.props.spotRange, 21);
  assert.equal(light.props.spotCastShadows, true);
  assert.equal(child.active, false);
  assert.equal(child.renderNode.active, false);
  assert.equal(first.enabledProperty.get(), true);
  first.setPositionPreview();
  assert.equal(child.active, true);
  assert.equal(light.enabled, true);
  assert.equal(light.props, first.lightRuntime);
  assert.deepEqual([...light.props.color], [...authored.color]);
  assert.equal(JSON.stringify(authored.toDescriptor()), before);
});

test('server accepts all built-in clip channels and enforces animation limits', async () => {
  const project = await expectSuccess(request('POST', '/api/projects'));
  const tracks = Object.entries(clipModule.registry).map(([property, spec]) => {
    const channels = {};
    for (const axis of clipModule.axes.slice(0, spec.labels.length)) {
      const values = [Number.isFinite(spec.min) ? spec.min : -1, spec.base, Number.isFinite(spec.max) ? spec.max : 181];
      channels[axis] = values.map((value, time) => ({
        id: property + axis + time, time, value, interpolation: spec.discrete ? 'step' : 'linear',
      }));
    }
    return { id: property, kind: 'property', channels,
      target: { component: spec.component, nodeId: null, instancePath: [], property } };
  });
  const descriptor = { schemaVersion: 1, frameRate: 30, duration: 2, loop: false, tracks };
  const post = data => request('POST', '/api/animation-clips', {
    name: 'Built-in channels', parentId: project.rootFolder, projectId: project.id, descriptor: data,
  });
  const { clip } = await expectSuccess(post(descriptor));
  assert.deepEqual(clip.descriptor, descriptor);
  await expectSuccess(request('DELETE', '/api/animation-clips/' + clip.id));
  for (const track of tracks) {
    const { property } = track.target;
    const spec = clipModule.registry[property];
    const reject = async channels => {
      const result = await post({ ...descriptor, tracks: [{ ...track, channels }] });
      assert.equal(result.status, 422, property);
    };
    const key = track.channels.x[0];
    const extra = clipModule.axes[spec.labels.length];
    if (extra) await reject({ [extra]: [key] });
    if (Number.isFinite(spec.min)) await reject({ x: [{ ...key, value: spec.min - 1 }] });
    if (Number.isFinite(spec.max)) await reject({ x: [{ ...key, value: spec.max + 1 }] });
    if (spec.discrete) await reject({ x: [{ ...key, interpolation: 'linear' }] });
  }
});

test('Standard PBR material values round trip without a project shader', async () => {
  const { standardPbr, standardPbrDefaults } = load('src/Renderer/shaders/descriptors/StandardPbr.ts');
  const project = await expectSuccess(request('POST', '/api/projects'));
  const properties = structuredClone(standardPbrDefaults());
  const folder = await expectSuccess(request('POST', '/api/materials?parentId=' + project.rootFolder,
    { name: 'Copper', shaderId: standardPbr.id, properties }));
  const path = '/api/materials/' + folder.itemId;
  const saved = await expectSuccess(request('GET', path));
  assert.equal(saved.shaderId, 0);
  assert.deepEqual(saved.properties, properties);
  properties[0].value.value = [0.7, 0.2, 0.1, 1];
  properties[1].value.value = 1;
  properties[2].value.value = 0.25;
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const { rows } = await db.query(
      "insert into textures(name, filename) values ('Brushed metal', 'brushed.png') returning id");
    for (const field of properties) {
      if (field.value.dataType === 'texture2D') field.value.value = rows[0].id;
    }
    properties.find(p => p.name === 'mapMode').value.value = 'orm';
    properties.find(p => p.name === 'normalStrength').value.value = 1.6;
    properties.find(p => p.name === 'normalConvention').value.value = 'directx';
    properties.find(p => p.name === 'clearCoat').value.value = 0.9;
    properties.find(p => p.name === 'coatRoughness').value.value = 0.18;
    properties.find(p => p.name === 'occlusionStrength').value.value = 0.6;
    await expectSuccess(request('PATCH', path, { shaderId: 0, properties }));
    const deletion = await request('DELETE', '/api/textures/' + rows[0].id);
    assert.equal(deletion.status, 409);
  } finally {
    await db.end();
  }
  const reopened = await expectSuccess(request('GET', path));
  assert.equal(reopened.shaderId, 0);
  assert.deepEqual(reopened.properties, properties);
});

test('project clips enforce revision, project ownership, player references and deletion', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const a = await expectSuccess(request('POST', '/api/projects'));
    const b = await expectSuccess(request('POST', '/api/projects'));
    const descriptor = { schemaVersion: 1, frameRate: 30, duration: 2, loop: false, tracks: [{
      id: 'position', kind: 'property',
      target: { nodeId: null, instancePath: [], component: 'Transform', property: 'translate' },
      channels: { x: [{ id: 'first', time: 0, value: 4, interpolation: 'step' }] },
    }] };
    const payload = { name: 'Slide', parentId: a.rootFolder, projectId: a.id, descriptor };
    const post = (body) => request('POST', '/api/animation-clips', body);
    assert.equal((await post({ ...payload, projectId: b.id })).status, 422);
    assert.equal((await post({ ...payload, descriptor: { ...descriptor, duration: 0 } })).status, 422);
    const malformed = structuredClone(payload);
    malformed.descriptor.tracks[0].channels.x.push({ id: 'overlap', time: 0, value: 2, interpolation: 'linear' });
    assert.equal((await post(malformed)).status, 422);
    const { clip, item } = await expectSuccess(post(payload));
    assert.equal(clip.revision, 1);
    const path = '/api/animation-clips/' + clip.id;
    const folder = '/api/folders/' + item.id;
    const list = async (project) => expectSuccess(request('GET', '/api/projects/' + project.id + '/animation-clips'));
    assert.deepEqual(await list(b), []);
    assert.deepEqual(await list(a), [{ ...clip, name: 'Slide' }]);
    const sequence = [
      { kind: 'marker', time: 0, id: 'm', name: 'Intro' },
      { kind: 'event', time: 1, id: 'e', name: 'Fire' },
      { kind: 'clip', time: 0, id: 'c', clipId: clip.id },
    ];
    const parent = { ...payload, name: 'Parent', descriptor: { ...descriptor, sequence } };
    assert.equal((await post({ ...parent, projectId: b.id, parentId: b.rootFolder })).status, 422);
    for (const bad of [{ ...sequence[1], time: 3 }, { ...sequence[1], name: '' }, { ...sequence[0], id: 'first' }]) {
      assert.equal((await post({ ...parent, descriptor: { ...descriptor, sequence: [bad] } })).status, 422);
    }
    const saved = await expectSuccess(post(parent));
    assert.deepEqual(saved.clip.descriptor.sequence, sequence);
    assert.equal((await request('DELETE', path)).status, 409);
    for (const clipId of [clip.id, saved.clip.id]) {
      const result = await request('PATCH', path, {
        expectedRevision: 1, descriptor: { ...descriptor, sequence: [{ ...sequence[2], clipId }] },
      });
      assert.equal(result.status, 422);
    }
    await expectSuccess(request('DELETE', '/api/animation-clips/' + saved.clip.id));
    await expectSuccess(request('PATCH', folder, { name: 'Renamed' }));
    assert.equal((await list(a))[0].name, 'Renamed');
    const rotation = {
      id: 'spin', kind: 'property',
      target: { nodeId: 42, instancePath: [8, 9], component: 'Transform', property: 'rotate' },
      channels: { y: [
        { id: 'start', time: 0, value: 0, interpolation: 'cubic', tangent: { mode: 'linked', slope: 1 } },
        { id: 'turn', time: 2, value: 4 * Math.PI, interpolation: 'linear',
          tangent: { mode: 'broken', incoming: 2, outgoing: -1 } },
      ] },
    };
    const scale = {
      id: 'size', kind: 'property', target: { ...rotation.target, property: 'scale' },
      channels: { z: [{ id: 'stretch', time: 1, value: 3, interpolation: 'step' }] },
    };
    for (const invalid of [rotation.target, { ...scale.target, instancePath: ['8'] },
      { ...scale.target, nodeId: null }, { ...scale.target, property: 'unknown' }]) {
      const tracks = [rotation, { ...scale, target: invalid }];
      assert.equal((await post({ ...payload, descriptor: { ...descriptor, tracks } })).status, 422);
    }
    for (const tangent of [null, { mode: 'linked' }, { mode: 'broken', incoming: 1, outgoing: '2' },
      { mode: 'unknown', slope: 1 }]) {
      const bad = structuredClone(rotation);
      bad.channels.y[0].tangent = tangent;
      assert.equal((await post({ ...payload, descriptor: { ...descriptor, tracks: [bad] } })).status, 422);
    }
    function componentTrack(component, property, value, axis = 'x', interpolation = 'linear') {
      return {
        id: property, kind: 'property', target: { ...rotation.target, component, property },
        channels: { [axis]: [{ id: property + '-key', time: 0, value, interpolation }] },
      };
    }
    for (const bad of [
      componentTrack('Light', 'emissionRate', 3), componentTrack('Light', 'spotRange', 0),
      componentTrack('Light', 'spotInnerAngle', 180), componentTrack('Light', 'intensity', 2, 'y'),
      componentTrack('ParticleSystem', 'lifetime', -1), componentTrack('Transform', 'enabled', 1),
      componentTrack('Cube', 'cubeEnabled', 0.5, 'x', 'step'),
      componentTrack('Cube', 'material:Cube:10:float:strength', 2, 'y'),
      componentTrack('Cube', 'material:Cube:10:vec3f:offset', 1, 'w'),
      componentTrack('Cube', 'material:ParticleSystem:10:color:tint', 1),
      componentTrack('Mesh', 'material:Cube:10:color:tint', 1),
      componentTrack('Mesh', 'material:Mesh:10:vec2f:offset', 1, 'z'),
      componentTrack('Cube', 'material:Cube:10:texture2D:albedo', 1),
      componentTrack('Cube', 'material:Cube:0:float:baseColor', 1),
      componentTrack('Mesh', 'material:Mesh:0:float:unrecognized', 1),
      componentTrack('Mesh', 'material:Mesh:0:float:mapMode', 1),
      componentTrack('Mesh', 'material:Mesh:0:float:normalConvention', 1),
      componentTrack('Mesh', 'material:Mesh:0:color:normalStrength', 1),
      componentTrack('Mesh', 'material:Mesh:0:color:clearCoat', 1),
      componentTrack('Cube', 'material:Cube:0:vec2f:coatRoughness', 1),
      componentTrack('Mesh', 'material:Mesh:0:color:occlusionStrength', 1),
      componentTrack('Mesh', 'material:Mesh:00:float:metallic', 1),
      componentTrack('ParticleSystem', 'material:ParticleSystem:0:float:roughness', 1),
    ]) {
      assert.equal((await post({ ...payload, descriptor: { ...descriptor, tracks: [bad] } })).status, 422);
    }
    const tracks = [...descriptor.tracks, rotation, scale,
      componentTrack('Cube', 'material:Cube:10:color:tint', 0.25, 'w'),
      componentTrack('Cube', 'material:Cube:0:color:baseColor', 0.3, 'z'),
      componentTrack('Mesh', 'material:Mesh:0:float:metallic', 1),
      componentTrack('Mesh', 'material:Mesh:0:float:roughness', 0.75),
      componentTrack('Mesh', 'material:Mesh:0:float:clearCoat', 0.8),
      componentTrack('Mesh', 'material:Mesh:0:float:coatRoughness', 0.14),
      componentTrack('Cube', 'material:Cube:0:float:clearCoat', 0.4),
      componentTrack('Cube', 'material:Cube:0:float:coatRoughness', 0.6),
      componentTrack('Mesh', 'material:Mesh:0:float:normalStrength', 1.5),
      componentTrack('Cube', 'material:Cube:0:float:normalStrength', 0),
      componentTrack('Cube', 'material:Cube:0:float:occlusionStrength', 0.6),
      componentTrack('Mesh', 'material:Mesh:0:float:occlusionStrength', 0.25),
      componentTrack('Mesh', 'material:Mesh:10:color:tint', 0.75, 'x'),
      componentTrack('ParticleSystem', 'material:ParticleSystem:10:vec2f:legacy_uv', -2, 'y'),
      componentTrack('Light', 'intensity', 2), componentTrack('Light', 'color', 0.25, 'z'),
      componentTrack('Light', 'spotRange', 3), componentTrack('ParticleSystem', 'emissionRate', 10),
      componentTrack('Transform', 'enabled', 1, 'x', 'step'), componentTrack('Cube', 'cubeEnabled', 0, 'x', 'step'),
    ];
    const patch = { descriptor: { ...descriptor, loop: true, tracks }, expectedRevision: 1 };
    const saves = await Promise.all([request('PATCH', path, patch), request('PATCH', path, patch)]);
    assert.deepEqual(saves.map(r => r.status).sort(), [200, 409]);
    const reopenedClip = await expectSuccess(request('GET', path));
    assert.equal(reopenedClip.revision, 2);
    assert.deepEqual(reopenedClip.descriptor, patch.descriptor);

    async function makePlayer(project) {
      const scene = await createScene(db, 'Player scene');
      await db.query("insert into folder_items(name,type,item_id,parent_id) values ('Player scene','scene',$1,$2)",
        [scene.id, project.rootFolder]);
      const loaded = await Scene.fromDescriptor(scene);
      const node = await loaded.addChild(undefined, 'Player', loaded.root);
      await loaded.setComponentPresence(node, 'AnimationPlayer', new AnimationPlayer().toDescriptor(false));
      return { loaded, node, scene };
    }

    const other = await makePlayer(b);
    const foreign = await request('PATCH',
      '/api/scene-objects/' + other.node.sceneObject.id + '/components/AnimationPlayer/property',
      { path: ['autoplay'], previous: { value: null }, value: { value: clip.id } });
    assert.equal(foreign.status, 422);
    const { loaded, node, scene } = await makePlayer(a);
    const machine = {
      enabled: true, entry: 'a',
      states: ['a', 'b'].map((id, i) => ({ id, name: id, clipId: clip.id, x: 10 + i * 200, y: 100 })),
      parameters: [{ id: 'p', name: 'Speed', value: 0 }],
      transitions: [{ from: 'a', to: 'b', fade: 0.5, condition: { parameter: 'p', op: '>', value: 1 } }],
      layers: [{ clipId: clip.id, weight: 0.5 }],
    };
    const patchGraph = (target, value) => request('PATCH',
      '/api/scene-objects/' + target.sceneObject.id + '/components/AnimationPlayer/property',
      { path: ['machine'], previous: null, value: { value } });
    assert.equal((await patchGraph(other.node, machine)).status, 422);
    for (const invalid of [{ entry: 'bad' }, { parameters: [] }, { layers: [{ clipId: clip.id, weight: 2 }] },
      { transitions: [{ from: 'a', to: 'missing', fade: 0 }] }]) {
      assert.equal((await patchGraph(node, { ...machine, ...invalid })).status, 422);
    }
    loaded.setComponentProperty(node, {
      componentType: 'AnimationPlayer', path: ['machine'], grouping: 'discrete', defaultValue: undefined,
      field: node.sceneObject.components.AnimationPlayer.machine,
    }, machine);
    await loaded.pendingSaves;
    const readGraph = async () => (await Scene.fromDescriptor(scene)).root.children[0]
      .sceneObject.components.AnimationPlayer.toDescriptor(false).machine;
    assert.deepEqual(await readGraph(), machine);
    assert.equal((await request('DELETE', folder)).status, 409);
    await loaded.stepSceneHistory('undo');
    assert.equal(await readGraph(), undefined);
    await loaded.stepSceneHistory('redo');
    assert.deepEqual(await readGraph(), machine);
    await loaded.stepSceneHistory('undo');

    const read = async () => (await Scene.fromDescriptor(scene)).root.children[0].sceneObject.components.AnimationPlayer;

    const setting = (key, value, defaultValue) => ({
      path: [key], value, defaultValue, field: node.sceneObject.components.AnimationPlayer[key],
    });
    loaded.setComponentProperties(node, 'AnimationPlayer', [
      setting('autoplay', clip.id, null), setting('speed', 1.5, 1),
    ]);
    await loaded.pendingSaves;
    assert.deepEqual(structuredClone((await read()).toDescriptor(false)), { speed: 1.5, autoplay: clip.id });
    loaded.setComponentProperties(node, 'AnimationPlayer', [
      setting('autoplay', null, clip.id), setting('speed', 2, 1),
    ]);
    await loaded.pendingSaves;
    assert.deepEqual(structuredClone((await read()).toDescriptor(false)), { speed: 2, autoplay: null });
    await loaded.stepSceneHistory('undo');
    assert.deepEqual(structuredClone((await read()).toDescriptor(false)), { speed: 1.5, autoplay: clip.id });
    await loaded.stepSceneHistory('undo');
    assert.deepEqual(structuredClone((await read()).toDescriptor(false)), { speed: 1, autoplay: null });
    await loaded.stepSceneHistory('redo');
    assert.equal((await request('DELETE', folder)).status, 409);
    await loaded.stepSceneHistory('undo');

    // A shared clip on a prefab definition is still in use after the ordinary player lets go.
    const definition = await makePlayer(a);
    await db.query("update folder_items set type = 'tree-node' where type = 'scene' and item_id = $1",
      [definition.scene.id]);
    const property = '/api/scene-objects/' + definition.node.sceneObject.id + '/components/AnimationPlayer/property';
    await expectSuccess(request('PATCH', property,
      { path: ['autoplay'], previous: { value: null }, value: { value: clip.id } }));
    await loaded.instantiatePrefab(definition.scene.id, loaded.root);
    const reopened = await Scene.fromDescriptor(scene);
    const inherited = reopened.root.children.find(child => child.sceneId === definition.scene.id).children[0];
    assert.deepEqual(inherited.sceneObject.components.AnimationPlayer.toDescriptor(false).autoplay, clip.id);
    assert.equal((await request('DELETE', path)).status, 409);
    await expectSuccess(request('PATCH', property,
      { path: ['autoplay'], previous: { value: clip.id }, value: { value: null } }));
    await expectSuccess(request('DELETE', folder));
    assert.deepEqual(await list(a), []);
    assert.equal((await request('GET', path)).status, 404);
  } finally {
    await db.end();
  }
});

function playerControls(node) {
  const modules = inspectorModules();
  const settings = load('src/AnimationEditor/PlayerSettings.tsx', {
    react: modules.react, 'mobx-react-lite': modules['mobx-react-lite'],
    '../Inspector/Fields/Binding': modules['./Fields/Binding'],
    '../Inspector/Fields/Controls': modules['./Fields/Controls'],
    '../Inspector/Fields/ComponentFields': modules['./Fields/ComponentFields'],
  }).default;
  const elements = inspectorElements(settings({
    node, player: node.sceneObject.components.AnimationPlayer, instance: true, editable: true, assets: [],
  }));
  const input = label => elements.find(el => el.props['aria-label'] === label).props;
  return {
    async removeOverride(key) {
      const { playerFields } = modules['./Fields/ComponentFields'];
      const target = playerFields[key].target(node.sceneObject.components.AnimationPlayer, node);
      node.scene.setComponentProperties(node, 'AnimationPlayer', [{ ...target, removeOverride: true }]);
      await node.scene.pendingSaves;
    },
    async speed(value) {
      input('Player speed').onBlur({ currentTarget: { valueAsNumber: value } });
      await node.scene.pendingSaves;
    },
    async autoplay(value) {
      const { playerFields } = modules['./Fields/ComponentFields'];
      const target = playerFields.autoplay.target(node.sceneObject.components.AnimationPlayer, node);
      node.scene.setComponentProperty(node, target, value === '' ? null : value);
      await node.scene.pendingSaves;
    },
  };
}

// Use the production SceneObject so explicit renames and player field synchronization
// follow the same paths as a scene opened by the editor.
async function connectTestDatabase(t) {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  t.after(() => db.end());
  return db;
}

async function nestedPersistenceScene(t, player = false, components = {}, rigTransform) {
  const db = await connectTestDatabase(t);
  const actor = await createScene(db, 'Actor');
  const rig = await createScene(db, 'Rig');
  const world = await createScene(db, 'Stage');
  if (rigTransform) {
    await db.query('insert into components(scene_object_id,type,props) values ($1,$2,$3)',
      [rig.objectId, 'Transform', JSON.stringify(rigTransform)]);
  }
  const ids = [];
  if (player) {
    const project = await expectSuccess(request('POST', '/api/projects'));
    for (const asset of [actor, rig, world]) {
      await db.query('insert into folder_items(name,type,item_id,parent_id) values ($1,$2,$3,$4)',
        [asset.name, asset === world ? 'scene' : 'tree-node', asset.id, project.rootFolder]);
    }

    for (const name of ['Walk', 'Run']) {
      const { clip } = await expectSuccess(request('POST', '/api/animation-clips', {
        name, parentId: project.rootFolder, projectId: project.id,
        descriptor: { schemaVersion: 1, frameRate: 30, duration: 2, loop: false, tracks: [] },
      }));
      ids.push(clip.id);
    }
    await db.query("insert into components(scene_object_id,type,props) values ($1,'AnimationPlayer',$2)",
      [actor.objectId, JSON.stringify({ autoplay: ids[0], speed: 1 })]);
  }
  for (const [type, descriptor] of Object.entries(components)) {
    await db.query('insert into components(scene_object_id,type,props) values ($1,$2,$3)',
      [actor.objectId, type, JSON.stringify(descriptor)]);
  }
  const group = await PropertyScene.fromDescriptor(rig);
  await group.instantiatePrefab(actor.id, group.root);
  const stage = await PropertyScene.fromDescriptor(world);
  await stage.instantiatePrefab(rig.id, stage.root);
  await stage.instantiatePrefab(rig.id, stage.root);
  const load = () => PropertyScene.fromDescriptor(world);
  const scene = await load();
  const [first, other] = scene.root.children;
  const local = first.children[0];
  const sibling = other.children[0];
  async function reopened() {
    const fresh = await load();
    return [first, other].map(rig =>
      fresh.root.children.find(node => node.actualNodeId === rig.actualNodeId).children[0]);
  }
  return { db, actor, group, scene, local, sibling, reopened, load, ids };
}

// Load the real material subscription registry with a preloaded shader.
// The scene fixture substitutes drawable creation, so no GPU is needed.
async function runtimePlacements(t) {
  const fixture = await nestedPersistenceScene(t, true, {
    Transform: {}, Light: { linear: 0.25 }, Cube: { materialId: 1, castShadows: true },
    ParticleSystem: { emissions: { rate: 12 }, renderer: { materialId: 1 } },
  });
  const { materialManager } = load('src/Renderer/Materials/MaterialManager.ts', {
    '../shaders/descriptors/StandardPbr': load('src/Renderer/shaders/descriptors/StandardPbr.ts'),
    '../../State/SaveQueue': load('src/State/SaveQueue.ts'),
    '../../Animation/Material': materialFields,
  });
  materialManager.materialItems.set(1, {
    shaderId: 4, properties: [],
    shaderDescriptor: { properties: [{ name: 'tint', dataType: 'color', value: [1, 0, 0, 1] }] },
  });
  t.mock.method(sceneMaterials, 'resolveParameters', materialManager.resolveParameters.bind(materialManager));
  return { ...fixture, materialManager };
}

function tintHandles(node) {
  return [node.cubeRuntime.material.parameter('tint'), node.particleRuntime.material.parameter('tint')];
}

test('warmed runtime handles isolate all five components and both material slots from authoring', async t => {
  const { scene, local, sibling, ids, materialManager } = await runtimePlacements(t);
  const [cube, emitter] = tintHandles(local);
  const [otherCube, otherEmitter] = tintHandles(sibling);
  const color = local.lightRuntime.color;
  const channels = local.lightColorChannels;
  assert.notEqual(channels, color);
  const props = local.sceneObject.components;
  const snapshot = () => Object.fromEntries(Object.entries(props).map(([type, component]) =>
    [type, editing.snapshot(component.toDescriptor(false))]));
  const authored = snapshot();
  const history = [scene.sceneUndo.length, scene.sceneRedo.length];
  const checks = [];
  function watch(target, ...methods) {
    for (const method of methods) checks.push([method, t.mock.method(target, method)]);
  }
  watch(mobx, 'reaction', 'autorun');
  watch(editing, 'snapshot', 'propertyDefinition');
  watch(inheritance, 'resolveFields', 'placementLayers', 'modifierChain');
  watch(local, 'getTopLevelModifierNode', 'syncRenderComponent');
  watch(scene.saves, 'enqueue');
  watch(scene, 'recordSceneEdit');
  watch(materialManager.saves, 'enqueue');
  watch(materialManager, 'animatedValues');
  watch(local.sceneObject, 'toDescriptor');
  for (const component of Object.values(props)) watch(component, 'toDescriptor');
  const probe = new mobx.Reaction('warmed handles', () => {}, error => { throw error; });
  try {
    probe.track(() => {
      for (let i = 1; i <= 100; i++) {
        const transform = local.transformRuntime;
        transform.setPosition(i - 1, 3, 1);
        transform.translateBy(1, -1, 2);
        transform.setRotation(0, i, 0);
        transform.setScale(1, 2, i);
        transform.enabled = i % 2 === 1;
        local.lightRuntime.lightType = 'spot';
        local.lightRuntime.spotRange = i;
        local.lightRuntime.spotCastShadows = true;
        local.lightRuntime.color = [i, 0, 0];
        color[2] = i;
        local.particleRuntime.emissionsEnabled = i % 2 === 1;
        local.lightRuntime.linear = i;
        local.cubeRuntime.castShadows = i % 2 === 1;
        local.animationPlayerRuntime.speed = i;
        local.particleRuntime.emissionRate = i;
        cube.value = [0, i, 0, 1];
        emitter.value = [0, 0, i, 1];
        assert.equal(local.transformRuntime.worldMatrix[12], i);
        assert.equal(transform.rotation[1], i);
        assert.equal(transform.scale[2], i);
        assert.equal(transform.active, i % 2 === 1);
        assert.equal(local.lightRuntime.color, color);
        assert.deepEqual([...color], [i, 0, i, 1]);
        assert.equal(local.lightColorChannels, channels);
        assert.deepEqual([...channels], [...color]);
        assert.equal(local.lightRuntime.spotRange, i);
        assert.equal(local.particleRuntime.emissionsEnabled, i % 2 === 1);
        assert.equal(local.lightRuntime.linear, i);
        assert.equal(local.cubeRuntime.castShadows, i % 2 === 1);
        assert.equal(local.animationPlayerRuntime.speed, i);
        assert.equal(local.animationPlayerRuntime.autoplay, ids[0]);
        assert.equal(local.particleRuntime.emissionRate, i);
        assert.equal(local.cubeRuntime.material.parameter('tint').value[1], i);
        assert.equal(local.particleRuntime.material.parameter('tint').value[2], i);
      }
    });
    assert.deepEqual(mobx.getDependencyTree(probe).dependencies ?? [], []);
  } finally {
    probe.dispose();
  }
  await scene.pendingSaves;
  for (const [name, spy] of checks) {
    assert.equal(spy.mock.callCount(), 0, name);
    spy.mock.restore();
  }
  assert.deepEqual(snapshot(), authored);
  assert.deepEqual([scene.sceneUndo.length, scene.sceneRedo.length], history);
  assert.equal(scene.saveErrors.size, 0);
  const verifyDefaults = (node, slotA, slotB) => {
    assert.equal(node.transformRuntime.position[0], 0);
    assert.deepEqual([...node.transformRuntime.rotation], [0, 0, 0]);
    assert.deepEqual([...node.transformRuntime.scale], [1, 1, 1]);
    assert.equal(node.transformRuntime.enabled, true);
    assert.equal(node.lightRuntime.lightType, 'point');
    assert.equal(node.lightRuntime.spotRange, 10);
    assert.equal(node.lightRuntime.spotCastShadows, false);
    assert.deepEqual([...node.lightRuntime.color], [1, 1, 1, 1]);
    assert.equal(node.particleRuntime.emissionsEnabled, true);
    assert.equal(node.lightRuntime.linear, 0.25);
    assert.equal(node.cubeRuntime.castShadows, true);
    assert.equal(node.animationPlayerRuntime.speed, 1);
    assert.equal(node.particleRuntime.emissionRate, 12);
    for (const handle of [slotA, slotB]) assert.deepEqual([...handle.value], [1, 0, 0, 1]);
  };
  verifyDefaults(sibling, otherCube, otherEmitter);
  local.resetRuntime();
  verifyDefaults(local, cube, emitter);
  assert.equal(local.lightRuntime.color, color);
  assert.deepEqual([...channels], [1, 1, 1, 1]);
  t.diagnostic('100 live iterations across five components and two material slots, zero authoring calls');
});

test('removing a paused scene restores persisted placement values and preserves pending redo', async t => {
  const { scene, local, sibling, materialManager, reopened } = await runtimePlacements(t);
  editEmission(local, 'rate', 21);
  await scene.pendingSaves;
  await scene.renameNode(local, 'Temporary');
  await scene.stepSceneHistory('undo');
  await scene.pendingSaves;
  assert.ok(scene.sceneUndo.length && scene.sceneRedo.length);
  const history = () => JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
  const before = history();
  const values = node => [
    [...node.transformRuntime.position], [...node.lightRuntime.color], node.cubeRuntime.castShadows,
    node.animationPlayerRuntime.speed, node.particleRuntime.emissionRate,
    ...tintHandles(node).map(handle => [...handle.value]),
  ];
  const expected = [local, sibling].map(values);
  assert.equal(local.particleRuntime.emissionRate, 21);
  assert.equal(sibling.particleRuntime.emissionRate, 12);
  const writes = [t.mock.method(scene, 'recordSceneEdit'), t.mock.method(scene.saves, 'enqueue'),
    t.mock.method(materialManager.saves, 'enqueue')];
  const graph = renderGraph(t);
  scene.renderScene();
  const clip = { duration: 2, tracks: [
    bindingTrack('translate', 'x', 4), bindingTrack('color', 'x', 0.5),
    bindingTrack('emissionRate', 'x', 8), bindingTrack(cubeTint, 'w', 0.5),
    bindingTrack(particleTint, 'w', 0.25),
  ] };
  const playback = new playbackModule.default(scene.root, { find: () => ({ clip }) });
  store.mainView.playback = playback;
  playback.play();
  await playback.frame(0, graph, async () => {});
  const [cube, emitter] = tintHandles(local);
  local.transformRuntime.setPosition(7, 3, 0);
  local.lightRuntime.color = [1, 0, 1, 1];
  local.cubeRuntime.castShadows = false;
  local.animationPlayerRuntime.speed = 2;
  local.particleRuntime.emissionRate = 55;
  playback.pause();
  cube.value = [0, 1, 0, 1];
  emitter.value = [0, 0, 1, 1];
  await playback.frame(250, graph, async () => {});
  assert.equal(local.transformRuntime.worldMatrix[12], 4);
  assert.equal(local.transformRuntime.worldMatrix[13], 3);
  assert.deepEqual([...local.light.renderColor], [0.5, 0, 1, 1]);
  const preview = local.positionPreview.components;
  assert.equal(preview.emissionRate[0], 8);
  assert.deepEqual([...preview[cubeTint]], [0, 1, 0, 0.5]);
  assert.deepEqual([...preview[particleTint]], [0, 0, 1, 0.25]);
  assert.deepEqual(values(sibling), expected[1]);

  scene.removeScene();
  assert.equal(graph.particleSystems.size, 0);
  scene.renderScene();
  assert.equal(tintHandles(local)[0], cube);
  assert.equal(tintHandles(local)[1], emitter);
  assert.deepEqual([local, sibling].map(values), expected);
  await scene.pendingSaves;
  for (const write of writes) assert.equal(write.mock.callCount(), 0);
  assert.equal(history(), before);
  assert.deepEqual((await reopened()).map(values), expected);
  await scene.stepSceneHistory('redo');
  await scene.pendingSaves;
  assert.equal((await reopened())[0].sceneObject.name.get(), 'Temporary');
  scene.dispose();
});

test('invalid live writes preserve all channels, material bindings, siblings and redo', async t => {
  const { scene, local, sibling, materialManager } = await runtimePlacements(t);
  await scene.renameNode(local, 'Performer');
  await scene.stepSceneHistory('undo');
  await scene.pendingSaves;
  assert.ok(scene.sceneRedo.length);
  const saves = [scene, materialManager].map(owner => t.mock.method(owner.saves, 'enqueue'));
  const { transformRuntime: transform, lightRuntime: light, cubeRuntime: cube,
    animationPlayerRuntime: player, particleRuntime: particles } = local;
  const handles = tintHandles(local);
  transform.setPosition(1, 2, 3e38);
  light.color = [2, 3, 4, 0.5];
  const read = node => {
    const { transformRuntime: live, lightRuntime: lamp } = node;
    return [live.enabled, [...live.position], [...live.rotation], [...live.scale], [...live.worldMatrix],
      lamp.lightType, lamp.castShadows, lamp.pointCastShadows, lamp.spotCastShadows, lamp.pointShadowDistance,
      lamp.spotRange, lamp.spotInnerAngle, lamp.spotOuterAngle, lamp.constant, lamp.linear, lamp.quadratic,
      [...lamp.color], node.cubeRuntime.castShadows, node.cubeRuntime.materialId, node.animationPlayerRuntime.speed,
      node.particleRuntime.settings, ...tintHandles(node).map(handle => [...handle.value])];
  };
  const state = () => JSON.stringify([read(local), read(sibling), scene.sceneUndo, scene.sceneRedo]);
  const before = state();
  const invalid = [
    () => { transform.enabled = 0; },
    () => transform.setPosition(4, 5, NaN),
    () => transform.setRotation(1, Infinity, 2),
    () => transform.setScale(3, 2, 1e40),
    () => transform.translateBy(4, '5', 6),
    () => transform.translateBy(4, 5, 3e38),
    () => transform.translateBy(4, 5, -4e38),
    () => { light.lightType = 'area'; },
    () => { light.castShadows = 1; },
    () => { light.pointCastShadows = 'false'; },
    () => { light.spotCastShadows = null; },
    () => { light.pointShadowDistance = 0.1; },
    () => { light.spotRange = 0; },
    () => { light.spotInnerAngle = -1; },
    () => { light.spotOuterAngle = 180; },
    () => { light.constant = '1'; },
    () => { light.linear = NaN; },
    () => { light.quadratic = Infinity; },
    () => { light.color = [1, 2]; },
    () => { light.color = [1, 2, 3, NaN]; },
    () => { light.color[2] = 1e40; },
    () => { cube.castShadows = 0; },
    () => { cube.materialId = -1; },
    () => { player.speed = 0; },
    () => player.play(-1),
    () => player.setParameter('speed', Infinity),
    () => { particles.emissionRate = -1; },
    () => { particles.emissionsEnabled = 1; },
    () => particles.update({ emissions: { rate: 99 }, duration: NaN }),
    () => particles.replaceBursts([null]),
    () => particles.setMaterial(-1),
    () => particles.setMesh(-1),
    ...handles.map(handle => () => { handle.value = [0, 1, 2, Infinity]; }),
  ];
  for (const write of invalid) {
    assert.throws(write, String(write));
    assert.equal(state(), before, String(write));
  }
  tintHandles(local).forEach((handle, index) => assert.equal(handle, handles[index]));
  await scene.pendingSaves;
  for (const save of saves) assert.equal(save.mock.callCount(), 0);
  assert.equal(scene.saveErrors.size, 0);
});

test('prefab navigation releases old material subscriptions and detaches emitters on entry and return', async t => {
  const { scene, local, sibling, materialManager } = await runtimePlacements(t);
  const watch = node => {
    const handles = tintHandles(node);
    assert.ok(handles.every(handle => handle.valid));
    const detach = t.mock.method(node.particleSystem, 'detachEmitter');
    return () => {
      assert.ok(handles.every(handle => !handle.valid));
      assert.equal(detach.mock.callCount(), 1);
      assert.equal(node.cubeDrawable, undefined);
      assert.equal(node.particleSystem.renderNode, null);
      assert.equal(materialManager.placements.size, 0);
      assert.deepEqual(tintHandles(node), [undefined, undefined]);
    };
  };
  const graph = renderGraph(t);
  scene.renderScene();
  let actor = local, other = sibling;
  for (let i = 0; i < 3; i++) {
    const old = [watch(actor), watch(other)];
    assert.equal(materialManager.placements.get(1).size, 4);
    assert.equal(await scene.pushTree(actor.id, actor.sceneId), true, scene.treeError);
    for (const released of old) released();
    assert.ok(scene.rootStack.every(entry => !('renderNode' in entry)));
    scene.renderScene();
    assert.equal(graph.particleSystems.size, 1);
    const inner = watch(scene.root);
    assert.equal(materialManager.placements.get(1).size, 2);
    assert.equal(await scene.popTree(), true, scene.treeError);
    inner();
    scene.renderScene();
    assert.equal(graph.particleSystems.size, 2);
    const restored = scene.root.children[0].children[0];
    assert.notEqual(restored, actor);
    assert.ok(tintHandles(restored).every(handle => handle.valid));
    assert.equal(materialManager.placements.get(1).size, 2);
    actor = restored;
    other = scene.root.children[1].children[0];
  }
  scene.dispose();
  assert.equal(materialManager.placements.size, 0);
});

test('field batches remove autoplay atomically while preserving explicit Off and equal overrides', async t => {
  const { scene, local, sibling, reopened, ids: [walk, run] } = await nestedPersistenceScene(t, true);
  const player = local.sceneObject.components.AnimationPlayer;
  const { playerFields } = inspectorModules()['./Fields/ComponentFields'];
  const { batchChange, batchRemoveOverride } = load('src/Inspector/Fields/Metadata.ts', {
    '../../Properties/Editing': editing,
  });
  const target = key => playerFields[key].target(player, local);
  const batch = (...edits) => scene.setComponentProperties(local, 'AnimationPlayer', edits);
  const change = (key, value) => batchChange(target(key), value);
  const remove = key => batchRemoveOverride(target(key));

  const verify = async (expected, id) => {
    await scene.pendingSaves;
    const [saved, other] = await reopened();
    for (const node of [local, saved]) {
      const current = node.sceneObject.components.AnimationPlayer;
      assert.deepEqual(structuredClone(current.toDescriptor(true)), expected);
      assert.equal(current.autoplay.get(), id);
      assert.equal(node.animationPlayerRuntime.autoplay, id);
    }
    for (const node of [sibling, other]) assert.equal(node.sceneObject.components.AnimationPlayer.hasOverrides, false);
  };
  batch(change('autoplay', run), change('speed', 3));
  const original = { autoplay: run, speed: 3 };
  await verify(original, run);
  const before = scene.sceneUndo.length;
  const writes = t.mock.method(Http.default, 'put');

  const removal = remove('autoplay');
  batch(change('speed', 2), removal);
  assert.equal(player.autoplay.override, false);
  assert.equal(scene.hasPendingOverride(removal.field), false);
  assert.equal(player.autoplay.get(), walk);
  await verify({ speed: 2 }, walk);
  assert.equal(writes.mock.callCount(), 1);
  assert.equal(scene.sceneUndo.length, before + 1);
  await scene.stepSceneHistory('undo');
  await verify(original, run);
  await scene.stepSceneHistory('redo');
  await verify({ speed: 2 }, walk);

  batch(change('autoplay', null));
  await verify({ autoplay: null, speed: 2 }, null);
  batch(change('autoplay', walk));
  await verify({ autoplay: walk, speed: 2 }, walk);
  batch(remove('autoplay'));
  await verify({ speed: 2 }, walk);
  await scene.stepSceneHistory('undo');
  await verify({ autoplay: walk, speed: 2 }, walk);
  await scene.stepSceneHistory('redo');
  await verify({ speed: 2 }, walk);
  const count = writes.mock.callCount();
  batch(remove('autoplay'));
  batch(remove('autoplay'), change('autoplay', null));
  batch(change('speed', 4), remove('machine'));
  batch(remove('speed'), change('autoplay', -1));
  batch(change('speed', 4), remove('speed'));
  batch(remove('speed'), { ...change('speed', 4), path: ['unknown'] });
  batch({ ...remove('speed'), value: 1 });
  batch({ ...remove('speed'), componentType: 'Light' });
  await verify({ speed: 2 }, walk);
  assert.equal(writes.mock.callCount(), count);
  assert.equal(scene.saveErrors.size, 0);
});

test('particle batch removal restores intermediate values, prunes groups and rolls back rejected edits',
  { timeout: 15000 }, async t => {
    const db = new Client({
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
      user: process.env.DB_USER, database: process.env.DB_DATABASE,
    });
    await db.connect();
    t.after(() => db.end());
    const base = await createScene(db, 'Emitter');
    const group = await createScene(db, 'Rig');
    const world = await createScene(db, 'Stage');
    await db.query("insert into components(scene_object_id,type,props) values ($1,'ParticleSystem',$2)",
      [base.objectId, JSON.stringify({ emissions: { rate: 12 } })]);
    const target = (node, key) => ({
      path: ['emissions', key], field: node.sceneObject.components.ParticleSystem.emissions[key],
      defaultValue: key === 'rate' ? 2 : true,
    });
    const batch = (node, ...edits) => node.scene.setComponentProperties(node, 'ParticleSystem', edits);
    const definition = await PropertyScene.fromDescriptor(base);
    batch(definition.root, { ...target(definition.root, 'rate'), value: 42 },
      { ...target(definition.root, 'enabled'), removeOverride: true });
    await definition.pendingSaves;
    assert.equal(definition.root.particleRuntime.emissionRate, 12);
    assert.equal(definition.canUndoScene, false);

    const rig = await PropertyScene.fromDescriptor(group);
    await rig.instantiatePrefab(base.id, rig.root);
    const inner = rig.root.children[0];
    batch(inner, { ...target(inner, 'rate'), value: 20 });
    await rig.pendingSaves;
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(group.id, scene.root);
    await scene.instantiatePrefab(group.id, scene.root);
    const [first, second] = scene.root.children;
    const node = first.children[0];
    const rate = target(node, 'rate');
    const enabled = target(node, 'enabled');
    const remove = { ...rate, removeOverride: true };
    const disable = { ...enabled, value: false };
    const saved = async () => (await db.query(
      'select scene_object from node_modifications where scene_id=$1 and node_id=$2',
      [world.id, first.actualNodeId],
    )).rows[0]?.scene_object?.ParticleSystem;
    batch(node, { ...rate, value: 30 });
    await scene.pendingSaves;
    const before = scene.sceneUndo.length;
    const preview = scene.beginPropertyEdit(node, { ...rate, componentType: 'ParticleSystem' });
    preview.preview(99);
    batch(node, remove, { ...enabled, value: 42 });
    assert.equal(node.particleRuntime.emissionRate, 99, 'invalid batch must not cancel the preview');
    const failed = delayFailure(scene, 'persistOverrideEdit');
    batch(node, remove, disable);
    await failed.ready;
    assert.equal(node.particleRuntime.emissionRate, 20);
    assert.equal(node.particleRuntime.emissionsEnabled, false);
    assert.equal(rate.field.override, false);
    failed.reject();
    await scene.pendingSaves;
    assert.equal(scene.sceneUndo.length, before);
    assert.equal(rate.field.override, true);
    assert.equal(enabled.field.override, false);
    assert.equal(node.particleRuntime.emissionRate, 30);
    assert.equal(node.particleRuntime.emissionsEnabled, true);
    assert.deepEqual(await saved(), { emissions: { rate: 30 } });

    const previewFailure = delayFailure(scene, 'persistOverrideEdit');
    batch(node, remove, disable);
    await previewFailure.ready;
    const newer = scene.beginPropertyEdit(node, { ...rate, componentType: 'ParticleSystem' });
    newer.preview(60);
    previewFailure.reject();
    await scene.pendingSaves;
    assert.equal(node.particleRuntime.emissionRate, 60);
    assert.equal(rate.field.override, true);
    newer.cancel();
    assert.equal(node.particleRuntime.emissionRate, 30);
    assert.equal(rate.field.override, true);

    const rejected = delayFailure(scene, 'persistOverrideEdit');
    batch(node, remove, disable);
    await rejected.ready;
    batch(node, { ...rate, value: 45 });
    rejected.reject();
    await scene.pendingSaves;
    assert.deepEqual(await saved(), { emissions: { rate: 45 } });
    assert.equal(node.particleRuntime.emissionRate, 45);
    assert.equal(node.particleRuntime.emissionsEnabled, true);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(await saved(), { emissions: { rate: 30 } });

    batch(node, remove, disable);
    await scene.pendingSaves;
    assert.deepEqual(await saved(), { emissions: { enabled: false } });
    batch(node, { ...enabled, removeOverride: true });
    await scene.pendingSaves;
    assert.equal(await saved(), undefined);
    assert.equal(node.particleRuntime.emissionsEnabled, true);
    assert.equal(node.particleRuntime.emissionRate, 20);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(await saved(), { emissions: { enabled: false } });
    await scene.stepSceneHistory('redo');
    assert.equal(await saved(), undefined);
    assert.equal(second.children[0].particleRuntime.emissionRate, 20);
    assert.equal(scene.saveErrors.size, 0);
    const loaded = await PropertyScene.fromDescriptor(world);
    for (const placement of loaded.root.children) {
      const emitter = placement.children[0];
      assert.equal(emitter.particleRuntime.emissionRate, 20);
      assert.equal(emitter.sceneObject.components.ParticleSystem.hasOverrides, false);
    }
  });

test('legacy player migration resolves aliases through nested prefab lists without materializing inheritance', async t => {
  const { db, actor, group, local, sibling, reopened, ids: [walk, run] } = await nestedPersistenceScene(t, true);
  const clips = [{ alias: 'Move', clipId: walk }, { alias: 'Unused', clipId: run }];
  await db.query("update components set props=$1 where scene_object_id=$2 and type='AnimationPlayer'",
    [{ speed: 1, autoplay: 'Move', clips }, actor.objectId]);
  const seed = async (node, player) => {
    const modifier = node.getTopLevelModifierNode().modifierNode;
    await db.query('insert into node_modifications(scene_id,node_id,path_id,scene_object) values ($1,$2,$3,$4)',
      [modifier.sceneId, modifier.id, node.getPathId(modifier), { AnimationPlayer: player, name: 'Alias test' }]);
  };
  await seed(group.root.children[0], { clips: [{ alias: 'Move', clipId: run }, { alias: 'Other', clipId: walk }] });
  await seed(local, { autoplay: 'Other', speed: 2 });
  await seed(sibling, { clips: [] });

  // Execute the actual Lucid migration twice in the disposable test database.
  // Leave the migration journal untouched.
  const { execFileSync } = await import('node:child_process');
  const { execPath } = await import('node:process');
  execFileSync(execPath, [
    '--import=ts-node-maintained/register/esm', '--input-type=module', '-e', `
      import 'reflect-metadata';
      import { Ignitor } from '@adonisjs/core';
      import { pathToFileURL } from 'node:url';
      const app = new Ignitor(pathToFileURL(process.cwd() + '/'), { importer: path => import(path) })
        .createApp('console');
      app.booting(async () => { await import('#start/env'); });
      await app.init();
      await app.boot();
      try {
        const { default: db } = await import('@adonisjs/lucid/services/db');
        const file = './database/migrations/1732487084679_direct_animation_autoplay.ts';
        const { default: Migration } = await import(file);
        for (let i = 0; i < 2; i++) await new Migration(db.connection(), file).execUp();
      } finally {
        await app.terminate();
      }`,
  ], { cwd: serverRepo });
  const [first, second] = await reopened();
  assert.equal(first.animationPlayerRuntime.autoplay, walk);
  assert.equal(second.animationPlayerRuntime.autoplay, null);
  assert.equal(first.sceneObject.name.get(), 'Alias test');
  assert.deepEqual(structuredClone(first.sceneObject.components.AnimationPlayer.toDescriptor(true)),
    { autoplay: walk, speed: 2 });
  const rows = await db.query("select props from components where scene_object_id=$1 and type='AnimationPlayer'",
    [actor.objectId]);
  assert.deepEqual(rows.rows[0].props, { speed: 1, autoplay: walk });
  const inner = group.root.children[0].getTopLevelModifierNode().modifierNode;
  const override = await db.query('select scene_object from node_modifications where node_id=$1', [inner.id]);
  assert.deepEqual(override.rows[0].scene_object.AnimationPlayer, { autoplay: run });
});

test('changing autoplay leaves the preview alone and stores only the selected ID', async t => {
  const { local, sibling, scene, reopened, ids: [walk, run] } = await nestedPersistenceScene(t, true);
  const player = local.sceneObject.components.AnimationPlayer;
  player.previewClipId = -1;
  const before = scene.sceneUndo.length;
  await playerControls(local).autoplay(run);
  await playerControls(local).autoplay(run);
  assert.equal(scene.sceneUndo.length, before + 1);
  assert.equal(player.previewClipId, -1);
  assert.equal(sibling.animationPlayerRuntime.autoplay, walk);
  assert.deepEqual(structuredClone((await reopened())[0].sceneObject.components.AnimationPlayer.toDescriptor(true)),
    { autoplay: run });
  await scene.stepSceneHistory('undo');
  assert.equal(local.animationPlayerRuntime.autoplay, walk);
  await scene.stepSceneHistory('redo');
  assert.equal(local.animationPlayerRuntime.autoplay, run);
});

test('rejected autoplay edits restore the local clip and preserve a queued speed edit', { timeout: 15000 }, async t => {
  const { scene, local, sibling, reopened, ids: [walk, run] } = await nestedPersistenceScene(t, true);
  const player = node => node.sceneObject.components.AnimationPlayer;
  await playerControls(local).autoplay(run);

  const before = scene.sceneUndo.length;
  const failure = delayFailure(scene, 'persistOverrideEdit');
  const assignment = playerControls(local).autoplay(walk);
  await failure.ready;
  assert.equal(player(local).autoplay.get(), walk);
  const newer = playerControls(local).speed(3);
  failure.reject();
  await Promise.all([assignment, newer]);
  await scene.pendingSaves;
  assert.equal(scene.sceneUndo.length, before + 1);
  const verify = async speed => {
    const [saved, other] = await reopened();
    for (const node of [local, saved]) {
      assert.deepEqual(structuredClone(player(node).toDescriptor(true)),
        speed === 1 ? { autoplay: run } : { autoplay: run, speed });
      assert.equal(player(node).autoplay.get(), run);
      assert.equal(node.animationPlayerRuntime.speed, speed);
    }
    for (const node of [sibling, other]) assert.equal(player(node).hasOverrides, false);
  };
  await verify(3);
  await scene.stepSceneHistory('undo');
  await verify(1);
  await scene.stepSceneHistory('redo');
  await verify(3);
});

test('a queued autoplay edit excludes a rejected speed change', { timeout: 15000 }, async t => {
  const { scene, local, reopened, ids: [walk, run] } = await nestedPersistenceScene(t, true);
  const current = local.sceneObject.components.AnimationPlayer;
  await playerControls(local).autoplay(run);

  const failure = delayFailure(scene, 'persistOverrideEdit');
  const speed = playerControls(local).speed(4);
  await failure.ready;
  const assignment = playerControls(local).autoplay(walk);
  failure.reject();
  await Promise.all([speed, assignment]);
  await scene.pendingSaves;
  const [saved] = await reopened();
  for (const node of [local, saved]) {
    const player = node.sceneObject.components.AnimationPlayer;
    assert.deepEqual(structuredClone(player.toDescriptor(true)), { autoplay: walk });
    assert.equal(player.autoplay.get(), walk);
    assert.equal(node.animationPlayerRuntime.speed, 1);
  }
  await scene.stepSceneHistory('undo');
  assert.deepEqual(structuredClone(current.toDescriptor(true)), { autoplay: run });
});

const projectTypes = load('src/Project/Types/types.ts');
const sceneProjectItem = load('src/Project/Types/SceneProjectItem.ts', {
  './types': projectTypes, './ProjectItem': load('src/Project/Types/ProjectItem.ts'),
  '../../Http/src': Http, '../../Scene/Types/Scene': { default: PropertyScene },
});
const navigationProject = load('src/Project/Types/Project.ts', {
  './types': projectTypes, './SceneProjectItem': sceneProjectItem, '../../Http/src': Http,
  '../../AnimationEditor/ClipLibrary': { default: class { async canLeave() { return true; } } },
}).default;

function renderGraph(t) {
  const graph = new SceneGraph();
  store.mainView = {
    clearProbe() { this.onProbeReset?.(); },
    addSceneNode: node => graph.addNode(node),
    removeSceneNode: (node, keepBatches) => graph.removeNode(node, keepBatches),
    clock: { restart() {} },
  };
  t.after(() => { delete store.mainView; });
  return graph;
}

test('cached switches stop playback, preserve handles and release scenes on project exit', async t => {
  const editor = await navigationStore();
  const { scene, local, load, materialManager } = await runtimePlacements(t);
  const graph = renderGraph(t);
  const next = await load();
  const other = next.root.children[0].children[0];
  const items = [scene, next].map((target, i) => {
    const item = new sceneProjectItem.default(i, 'Stage', null, target.id);
    item.item = target;
    return item;
  });
  mobx.runInAction(() => { editor.project.projectItems = { items: [{ items }] }; });
  const handles = [...tintHandles(local), ...tintHandles(other)];
  const autoplay = local.sceneObject.components.AnimationPlayer.autoplay;
  const observers = () => mobx.getObserverTree(autoplay, 'value').observers?.length ?? 0;
  const idle = observers();
  const detached = t.mock.method(local.particleSystem, 'detachEmitter');
  const resets = t.mock.method(local.particleSystem, 'resetSimulation');
  const restarts = t.mock.method(store.mainView.clock, 'restart');
  for (let i = 0; i < 3; i++) {
    await editor.openItem(items[0]);
    assert.equal(editor.scene, scene);
    assert.equal(graph.particleSystems.size, 2);
    assert.equal(graph.lights.size, 2);
    assert.ok(graph.particleSystems.has(local.particleSystem));
    const playback = new playbackModule.default(scene.root, { find: () => ({ clip: { duration: 2, tracks: [] } }) });
    store.mainView.playback = playback;
    playback.seek(1);
    assert.equal(observers(), idle + 1);
    const count = resets.mock.callCount();
    await editor.openItem(items[0]);
    assert.equal(restarts.mock.callCount(), 2 * i + 1);
    assert.equal(resets.mock.callCount(), count);
    assert.equal(playback.time, 1);
    await editor.openItem(items[1]);
    assert.equal(playback.active, false);
    assert.equal(observers(), idle);
    assert.equal(graph.particleSystems.size, 2);
    assert.equal(graph.lights.size, 2);
    assert.ok(!graph.particleSystems.has(local.particleSystem));
    assert.ok(graph.particleSystems.has(other.particleSystem));
    assert.equal(scene.root.renderNode.parentNode, null);
    assert.equal(graph.rootRenderNode.nodes.length, 1);
    assert.equal(detached.mock.callCount(), 0);
    assert.equal(materialManager.placements.get(1).size, 4);
    [...tintHandles(local), ...tintHandles(other)].forEach((handle, index) => assert.equal(handle, handles[index]));
  }
  assert.equal(await editor.openProject(2), true);
  assert.ok(items.every(item => !item.item));
  assert.ok(handles.every(handle => !handle.valid));
  assert.equal(detached.mock.callCount(), 1);
  assert.equal(materialManager.placements.size, 0);
  assert.equal(graph.rootRenderNode.nodes.length, 0);
  assert.equal(graph.particleSystems.size, 0);
  assert.equal(graph.lights.size, 0);
});

test('refreshing folder listings retains cached scenes and nested folders until project exit', async t => {
  const project = new navigationProject();
  const scene = new sceneProjectItem.default(1, 'Stage', null, 42);
  const nested = { id: 2, type: 'folder', itemId: null, items: [] };
  const refreshed = Promise.withResolvers();
  const folder = { items: [scene, nested], addItems: items => refreshed.resolve(items) };
  const dispose = t.mock.method(scene, 'dispose');
  t.mock.method(Http.default, 'get', async () => ({ ok: true, body: async () => [
    { id: 2, type: 'folder', itemId: null, name: 'Nested' },
    { id: 1, type: 'scene', itemId: 42, name: 'Renamed' },
  ] }));
  project.getFolder(folder);
  const items = await refreshed.promise;
  assert.equal(items[0], nested);
  assert.equal(items[1], scene);
  assert.equal(scene.name, 'Renamed');
  mobx.runInAction(() => { project.projectItems = { items }; });
  project.releaseScenes();
  assert.equal(dispose.mock.callCount(), 1);
});

test('overlapping scene loads share one request and a retired project discards late bindings', async t => {
  const { scene, local, materialManager } = await runtimePlacements(t);
  const handles = tintHandles(local);
  const started = Promise.withResolvers();
  const done = Promise.withResolvers();
  const get = t.mock.method(Http.default, 'get', async () => ({ ok: true, body: async () => ({}) }));
  t.mock.method(PropertyScene, 'fromDescriptor', async () => { started.resolve(); return done.promise; });
  const item = new sceneProjectItem.default(1, 'Late scene', null, scene.id);
  const first = item.getItem();
  const second = item.getItem();
  await started.promise;
  assert.equal(get.mock.callCount(), 1);
  item.dispose();
  done.resolve(scene);
  assert.deepEqual(await Promise.all([first, second]), [null, null]);
  assert.equal(await item.getItem(), null);
  assert.equal(item.item, null);
  assert.ok(handles.every(handle => !handle.valid));
  assert.equal(materialManager.placements.size, 0);
});

test('a cached scene ignores a prefab load completed after departure', async t => {
  const { scene, local, materialManager } = await runtimePlacements(t);
  const graph = renderGraph(t);
  scene.renderScene();
  const original = scene.root;
  const create = scene.createTree.bind(scene);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  t.mock.method(scene, 'createTree', async (...args) => {
    const tree = await create(...args);
    started.resolve(tree);
    await finish.promise;
    return tree;
  });
  const request = scene.pushTree(local.id, local.sceneId);
  const pending = await started.promise;
  const handles = tintHandles(pending);
  scene.removeScene();
  finish.resolve();
  assert.equal(await request, false);
  assert.equal(scene.root, original);
  assert.ok(handles.every(handle => !handle.valid));
  assert.equal(materialManager.placements.size, 0);
  assert.equal(graph.rootRenderNode.nodes.length, 0);
  scene.renderScene();
  assert.equal(graph.particleSystems.size, 2);
  scene.dispose();
});

// The browser fixtures stub the global store. Exercise the real navigation
// methods here, with renderer and project startup isolated from the database.
async function navigationStore() {
  const file = 'src/State/store.ts';
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const imports = {
    mobx,
    react: { default: { createContext: () => ({}) } },
    '../Project/Types/types': projectTypes,
    '../Project/Types/Project': { default: class extends navigationProject {
      async open(id) { this.id = id; }
    } },
    '../Renderer/Renderer': { default: { create: async () => ({ camera: {} }) } },
    './Modeler': { default: class {} },
    './UndoQueue': { default: class {} },
  };
  const exports = {};
  await vm.runInNewContext('(async () => {\n' + outputText + '\n})()', {
    exports, require: id => imports[id] ?? {}, localStorage: { getItem() {}, setItem() {} },
  }, { filename: file });
  await mobx.when(() => !exports.store.projectLoading);
  assert.equal(exports.store.project.id, 1);
  return exports.store;
}

test('scene and project switches wait for later saves and ignore superseded requests', { timeout: 15000 }, async t => {
  const editor = await navigationStore();
  const { scene, local, load, reopened } = await nestedPersistenceScene(t);
  const next = await load();
  const events = [];
  const item = target => ({ type: 'scene', getItem: async () => target });
  scene.removeScene = () => events.push('left');
  next.renderScene = () => events.push('opened');
  next.removeScene = () => events.push('closed');
  mobx.runInAction(() => { editor.scene = scene; });

  const first = delayFailure(scene, 'persistOverrideEdit');
  local.changeName('Rejected');
  await first.ready;
  const stale = editor.openItem(item({ renderScene() { events.push('stale'); } }));
  await delay(0);
  const current = editor.openItem(item(next));
  await delay(0);
  assert.deepEqual(events, []);

  // Queue another edit after both navigation requests captured pendingSaves.
  const gate = Promise.withResolvers();
  const persist = scene.persistOverrideEdit.bind(scene);
  scene.persistOverrideEdit = async (...args) => { await gate.promise; return persist(...args); };
  local.changeName('Lead');
  first.reject();
  await stale;
  await delay(0);
  assert.deepEqual(events, []);
  gate.resolve();
  await current;
  assert.deepEqual(events, ['left', 'opened']);
  assert.equal(editor.scene, next);
  assert.equal((await reopened())[0].sceneObject.name.get(), 'Lead');
  assert.equal(scene.saveErrors.size, 0);

  const pending = delayFailure(next, 'persistRename');
  const closingRoot = next.root;
  closingRoot.changeName('Rejected');
  await pending.ready;
  const cancelled = editor.openProject(2);
  await delay(0);
  const latest = editor.openProject(3);
  await delay(0);
  assert.equal(editor.scene, next);
  assert.equal(editor.project.id, 1);
  pending.reject();
  assert.equal(await cancelled, false);
  assert.equal(await latest, true);
  assert.equal(closingRoot.sceneObject.name.get(), 'Stage');
  assert.equal(next.root, undefined);
  assert.equal(next.saveErrors.size, 1);
  assert.deepEqual(events, ['left', 'opened', 'closed']);
  assert.equal(editor.project.id, 3);
  assert.equal(editor.scene, undefined);
});

test('nested renames restore the intermediate prefab label on rejection and Revert', async t => {
  const { scene, local, sibling, reopened } = await nestedPersistenceScene(t);
  const label = local.sceneObject.name;
  async function menu(action) {
    const item = scene.getApplyTargets(local, 'name').find(item => item.label === action);
    assert.ok(item, action);
    item.action();
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
  }
  await scene.renameNode(local, 'Performer');
  await menu('Apply as override in Rig');
  assert.equal(label.override, false);
  assert.equal(sibling.sceneObject.name.get(), 'Performer');
  const failure = delayFailure(scene, 'persistOverrideEdit');
  local.changeName('Rejected');
  await failure.ready;
  failure.reject();
  await scene.pendingSaves;
  assert.equal(label.get(), 'Performer');
  assert.equal(label.override, false);
  await scene.renameNode(local, 'Solo');
  assert.equal(scene.undoSceneLabel, 'Undo Rename Performer');
  await menu('Revert Override');
  assert.equal(label.get(), 'Performer');
  assert.equal(label.override, false);
  await scene.stepSceneHistory('undo');
  const [saved, other] = await reopened();
  assert.equal(saved.sceneObject.name.get(), 'Solo');
  assert.equal(saved.sceneObject.name.override, true);
  assert.equal(other.sceneObject.name.get(), 'Performer');
});

test('scene-owned attachments rename as definitions and replay under a prefab', async t => {
  const { scene, local, load } = await nestedPersistenceScene(t);
  const child = await scene.addChild(undefined, 'Attachment', local);
  assert.ok(child);
  await scene.renameNode(child, 'Socket');
  assert.equal(child.sceneObject.name.get(), 'Socket');
  assert.equal(child.sceneObject.name.override, false);
  assert.equal(scene.undoSceneLabel, 'Undo Rename Attachment');
  await scene.stepSceneHistory('undo');
  assert.equal(child.sceneObject.name.get(), 'Attachment');
  await scene.stepSceneHistory('redo');
  const fresh = await load();
  const rig = fresh.root.children.find(node => node.actualNodeId === local.parent.actualNodeId);
  assert.equal(rig.children[0].children[0].sceneObject.name.get(), 'Socket');
  assert.equal(scene.saveErrors.size, 0);
});

for (const placement of [false, true]) {
  test(`queued renames preserve the latest label on a ${placement ? 'placement' : 'definition'}`, async t => {
    const { scene, local, load, reopened } = await nestedPersistenceScene(t);
    const node = placement ? local : scene.root;
    const label = node.sceneObject.name;
    const original = label.get();
    const method = placement ? 'persistOverrideEdit' : 'persistRename';
    const first = delayFailure(scene, method);
    node.changeName('Rejected');
    await first.ready;
    const changes = [];
    const dispose = mobx.reaction(() => label.get(), value => changes.push(value));
    node.changeName('Lead');
    first.reject();
    await scene.pendingSaves;
    dispose();
    assert.deepEqual(changes, ['Lead']);
    assert.equal(scene.saveErrors.size, 0);
    assert.equal(scene.sceneUndo.length, 1);
    assert.equal(scene.undoSceneLabel, 'Undo Rename ' + original);
    node.changeName('Second');
    node.changeName('Third');
    assert.equal(label.get(), 'Third');
    await scene.pendingSaves;
    assert.equal(scene.sceneUndo.length, 3);
    assert.equal(scene.undoSceneLabel, 'Undo Rename Second');
    const last = delayFailure(scene, method);
    node.changeName('Rejected');
    await last.ready;
    const undo = scene.stepSceneHistory('undo');
    last.reject();
    await undo;
    assert.equal(scene.sceneUndo.length, 3);
    assert.equal(label.get(), 'Third');
    assert.equal(label.override, placement);
    const saved = placement ? (await reopened())[0] : (await load()).root;
    assert.equal(saved.sceneObject.name.get(), 'Third');
    await scene.stepSceneHistory('undo');
    assert.equal(label.get(), 'Second');
    await scene.stepSceneHistory('undo');
    assert.equal(label.get(), 'Lead');
    await scene.stepSceneHistory('undo');
    assert.equal(label.get(), original);
    assert.equal(label.override, false);
  });

  test(`rename recovery and history on a ${placement ? 'nested placement' : 'definition'}`, { timeout: 15000 }, async t => {
    const { scene, local, sibling, reopened, load } = await nestedPersistenceScene(t);
    const node = placement ? local : scene.root;
    const original = placement ? 'Actor' : 'Stage';
    const next = 'Lead';
    async function savedName() {
      if (!placement) return (await load()).root.sceneObject.name.get();
      const [saved, other] = await reopened();
      assert.equal(other.sceneObject.name.get(), 'Actor');
      assert.equal(other.sceneObject.name.override, false);
      return saved.sceneObject.name.get();
    }
    const failure = delayFailure(scene, placement ? 'persistOverrideEdit' : 'persistRename');
    const writes = t.mock.method(Http.default, placement ? 'put' : 'patch');
    node.changeName('   ');
    assert.equal(node.sceneObject.name.get(), original);
    node.changeName('  Rejected  ');
    assert.equal(node.sceneObject.name.get(), 'Rejected');
    assert.equal(node.sceneObject.name.override, placement);
    assert.equal(scene.canUndoScene, true);
    await failure.ready;
    assert.equal(await savedName(), original);
    failure.reject();
    await scene.pendingSaves;
    assert.equal(scene.sceneUndo.length, 0);
    assert.equal(scene.saveErrors.size, 1);
    assert.equal(await savedName(), original);
    assert.equal(node.sceneObject.name.get(), original);
    assert.equal(node.sceneObject.name.override, false);
    node.changeName('  Lead  ');
    assert.equal(node.sceneObject.name.get(), next);
    await scene.pendingSaves;
    assert.equal(scene.saveErrors.size, 0);
    assert.equal(scene.sceneUndo.length, 1);
    assert.equal(scene.undoSceneLabel, 'Undo Rename ' + original);
    async function verify(expected) {
      assert.equal(node.sceneObject.name.get(), expected);
      assert.equal(node.sceneObject.name.override, placement && expected !== original);
      assert.equal(sibling.sceneObject.name.get(), 'Actor');
      assert.equal(await savedName(), expected);
    }
    await verify(next);
    node.changeName('  Lead ');
    await scene.pendingSaves;
    assert.equal(writes.mock.callCount(), 1, 'Only the successful rename should reach storage');
    assert.equal(scene.sceneUndo.length, 1);
    await scene.stepSceneHistory('undo');
    await verify(original);
    await scene.stepSceneHistory('redo');
    await verify(next);

    if (placement) {
      // Another open scene has advanced the stored placement name.
      const [concurrent] = await reopened();
      concurrent.changeName('Newer');
      await concurrent.scene.pendingSaves;
      assert.equal(await savedName(), 'Newer');
    } else {
      // Definition replay checks the open hierarchy against its expected name.
      node.sceneObject.name.replace('Newer');
    }
    await scene.stepSceneHistory('undo');
    assert.ok(scene.saveErrors.has('scene-history'));
    assert.equal(scene.sceneUndo.length, 1);
    assert.equal(scene.canRedoScene, false);
    assert.equal(await savedName(), placement ? 'Newer' : next);
    assert.equal(node.sceneObject.name.get(), placement ? next : 'Newer');
  });
}

test('nested player overrides inherit independently, undo, reload and protect autoplay clips', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const project = await expectSuccess(request('POST', '/api/projects'));
    const foreign = await expectSuccess(request('POST', '/api/projects'));
    async function asset(owner) {
      const { clip } = await expectSuccess(request('POST', '/api/animation-clips', {
        name: 'Walk', parentId: owner.rootFolder, projectId: owner.id,
        descriptor: { schemaVersion: 1, frameRate: 30, duration: 2, loop: false, tracks: [] },
      }));
      return clip.id;
    }
    const clipId = await asset(project);
    const other = await asset(foreign);
    const leaf = await createScene(db, 'Actor');
    const outer = await createScene(db, 'Group');
    const main = await createScene(db, 'World');
    for (const scene of [leaf, outer, main]) {
      await db.query('insert into folder_items(name,type,item_id,parent_id) values ($1,$2,$3,$4)',
        [scene.name, scene === main ? 'scene' : 'tree-node', scene.id, project.rootFolder]);
    }
    const base = { speed: 1, autoplay: null };
    await db.query("insert into components(scene_object_id,type,props) values ($1,'AnimationPlayer',$2)",
      [leaf.objectId, JSON.stringify(base)]);
    const group = await Scene.fromDescriptor(outer);
    await group.instantiatePrefab(leaf.id, group.root);
    const inner = group.root.children[0];
    const player = node => node.sceneObject.components.AnimationPlayer;
    async function menu(node, property, label) {
      const actions = node.scene.getApplyTargets(node, 'AnimationPlayer', property);
      const option = actions.find(item => item.label === label);
      assert.ok(option, actions.map(item => item.label).join(', '));
      option.action();
      await node.scene.pendingSaves;
      await delay(0);
      assert.deepEqual([...node.scene.saveErrors.values()], []);
    }

    await playerControls(inner).speed(2);
    assert.deepEqual([...group.saveErrors.values()], []);
    const scene = await Scene.fromDescriptor(main);
    await scene.instantiatePrefab(outer.id, scene.root);
    await scene.instantiatePrefab(outer.id, scene.root);
    const [first, second] = scene.root.children.map(node => node.children[0]);
    const read = async () => {
      const reopened = await Scene.fromDescriptor(main);
      const root = reopened.root.children.find(node => node.actualNodeId === scene.root.children[0].actualNodeId);
      return player(root.children[0]);
    };
    assert.equal(player(first).hasOverrides, false);
    assert.equal(player(first).speed.get(), 2);

    const undoCount = scene.sceneUndo.length;
    const live = first.animationPlayerRuntime;
    assert.equal(live.speed, 2);
    live.speed = 7;
    assert.equal(second.animationPlayerRuntime.speed, 2);
    await scene.pendingSaves;
    assert.equal((await read()).speed.get(), 2);
    assert.equal(scene.sceneUndo.length, undoCount);
    assert.equal(player(first).hasOverrides, false);
    player(first).previewClipId = clipId;

    await playerControls(first).speed(2);
    await playerControls(first).autoplay('');
    assert.equal(scene.sceneUndo.length, undoCount);
    assert.equal(player(first).previewClipId, clipId);
    assert.equal(player(first).hasOverrides, false);
    const modifier = first.getTopLevelModifierNode().modifierNode;
    for (const value of [{ speed: 0 }, { autoplay: other }, { clips: [] }, { autoplay: 'Missing' }]) {
      const response = await request('PUT', '/api/node-modifications', {
        sceneId: main.id, modifierNodeId: modifier.id, pathId: first.getPathId(modifier),
        change: { key: 'AnimationPlayer', previous: null, value, target: { nodeId: first.id, sceneId: first.sceneId } },
      });
      assert.equal(response.status, 422);
    }
    // Returning to the inherited value keeps an existing override. Reverting
    // changes membership even though the displayed value stays the same.
    await playerControls(first).speed(3);
    assert.equal(live.speed, 3);
    await playerControls(inner).speed(3);
    assert.equal((await read()).speed.toDescriptor(true), 3);
    await playerControls(inner).speed(4);
    const changedParent = await Scene.fromDescriptor(main);
    for (const placement of changedParent.root.children) {
      const local = placement.actualNodeId === scene.root.children[0].actualNodeId;
      assert.equal(player(placement.children[0]).speed.get(), local ? 3 : 4);
      assert.equal(player(placement.children[0]).speed.override, local);
    }
    await playerControls(inner).speed(2);
    await playerControls(first).speed(2);
    assert.deepEqual(structuredClone((await read()).toDescriptor(true)), { speed: 2 });
    await menu(first, 'speed', 'Apply as override in Group');
    assert.equal((await read()).speed.override, false);
    await scene.stepSceneHistory('undo');
    assert.equal((await read()).speed.toDescriptor(true), 2);
    await menu(first, 'speed', 'Revert Override');
    assert.equal((await read()).speed.override, false);
    await scene.stepSceneHistory('undo');
    assert.equal((await read()).speed.toDescriptor(true), 2);
    await scene.stepSceneHistory('redo');
    assert.equal((await read()).hasOverrides, false);
    await playerControls(first).autoplay(clipId);
    await playerControls(first).autoplay('');
    assert.deepEqual(structuredClone((await read()).toDescriptor(true)), { autoplay: null });
    await scene.stepSceneHistory('undo');
    const off = scene.beginPropertyEdit(first, {
      componentType: 'AnimationPlayer', path: ['autoplay'], field: player(first).autoplay, defaultValue: null,
    });
    assert.equal(off.preview(null), true);
    off.commit();
    await scene.pendingSaves;
    assert.deepEqual(structuredClone((await read()).toDescriptor(true)), { autoplay: null });
    await scene.stepSceneHistory('undo');
    assert.equal(player(first).autoplay.get(), clipId);
    assert.equal(scene.beginPropertyEdit(first, {
      componentType: 'AnimationPlayer', path: ['machine'], field: player(first).machine, defaultValue: undefined,
    }), undefined);
    await playerControls(first).speed(3);
    assert.deepEqual([...scene.saveErrors.values()], []);
    assert.deepEqual(structuredClone((await read()).toDescriptor(true)), { speed: 3, autoplay: clipId });
    assert.equal(player(second).speed.get(), 2);
    assert.equal(player(second).autoplay.get(), null);
    await scene.stepSceneHistory('undo');
    assert.equal(player(first).speed.get(), 2);
    assert.equal(player(first).autoplay.get(), clipId);
    await scene.stepSceneHistory('redo');
    assert.equal(player(first).speed.get(), 3);
    await scene.instantiatePrefab(outer.id, scene.root);
    const pinned = scene.root.children[2].children[0];
    await playerControls(pinned).speed(6);
    player(second).previewClipId = clipId;

    await menu(first, 'speed', 'Apply as override in Group');
    assert.equal(player(second).speed.get(), 3);
    assert.equal(player(second).previewClipId, clipId);

    assert.equal(player(pinned).speed.get(), 6);
    await playerControls(pinned).removeOverride('speed');
    assert.equal(player(pinned).speed.get(), 3);
    await scene.stepSceneHistory('undo');
    assert.equal(player(pinned).speed.toDescriptor(true), 6);
    assert.equal(player(first).speed.override, false);
    assert.equal((await read()).speed.get(), 3);
    await scene.stepSceneHistory('undo');
    assert.equal(player(first).speed.toDescriptor(true), 3);
    assert.equal(player(second).speed.get(), 2);
    await menu(first, 'speed', 'Revert Override');
    assert.equal((await read()).speed.get(), 2);

    await menu(first, 'autoplay', 'Revert Override');
    assert.equal((await read()).hasOverrides, false);
    await playerControls(first).autoplay(clipId);
    await menu(first, 'autoplay', 'Apply as override in Group');
    assert.equal(player(second).autoplay.get(), clipId);
    await scene.stepSceneHistory('undo');
    assert.equal(player(second).autoplay.get(), null);
    await menu(first, 'autoplay', 'Revert Override');
    await playerControls(inner).autoplay(clipId);

    const updated = await Scene.fromDescriptor(main);
    const [one, two] = updated.root.children.map(node => node.children[0]);
    assert.equal(player(one).autoplay.get(), clipId);
    await playerControls(one).autoplay('');
    assert.equal(player(two).autoplay.get(), clipId);
    const refreshed = await Scene.fromDescriptor(main);
    const muted = refreshed.root.children.find(node => node.actualNodeId === updated.root.children[0].actualNodeId);
    assert.equal(player(muted.children[0]).autoplay.get(), null);
    assert.equal(player(muted.children[0]).hasOverrides, true);
    await playerControls(one).removeOverride('autoplay');
    assert.equal(player(one).autoplay.get(), clipId);
    assert.equal((await request('DELETE', '/api/animation-clips/' + clipId)).status, 409);

    await menu(inner, 'autoplay', 'Apply to Actor');
    const definition = async () => player((await Scene.fromDescriptor(leaf)).root).toDescriptor(false);

    assert.equal((await definition()).autoplay, clipId);
    await playerControls(inner).autoplay('');
    await menu(inner, 'autoplay', 'Apply to Actor');

    assert.equal((await definition()).autoplay, null);
    await group.stepSceneHistory('undo');
    assert.equal((await definition()).autoplay, clipId);
    await group.stepSceneHistory('redo');

    assert.deepEqual(structuredClone(await definition()), base);
    await expectSuccess(request('DELETE', '/api/animation-clips/' + clipId));
  } finally {
    await db.end();
  }
});

test('Mesh material playback and script handles leave saved state and history untouched', async t => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const world = await createScene(db, 'Animated mesh');
    const property = 'material:Mesh:4:color:legacy_tint';
    const clip = { duration: 2, loop: false, tracks: [{
      target: { nodeId: null, instancePath: [], component: 'Mesh', property },
      channels: { w: [{ time: 0, value: 0.5, interpolation: 'step' }] },
    }] };
    for (const [type, props] of Object.entries({ Mesh: { materialId: 1 }, AnimationPlayer: { autoplay: 1 } })) {
      await db.query('insert into components(scene_object_id,type,props) values ($1,$2,$3)',
        [world.objectId, type, JSON.stringify(props)]);
    }
    const scene = await PropertyScene.fromDescriptor(world);
    const node = scene.root;
    const history = () => JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
    const before = history();
    const saves = t.mock.method(scene.saves, 'enqueue');
    const playback = new playbackModule.default(node, { find: () => ({ clip }) });
    playback.seek(1);
    const runtime = node.meshRuntime;
    const tint = runtime.material.parameter('tint');
    tint.value = [0, 1, 0, 1];
    playback.seek(1);
    assert.deepEqual([...runtime.material.pose[property]], [0, 1, 0, 0.5]);
    runtime.materialId = 2;
    await new Promise(setImmediate);
    assert.equal(tint.valid, false);
    assert.deepEqual([...runtime.material.pose[property]], [2, 0, 0, 0.5]);
    playback.stop();
    await scene.pendingSaves;
    assert.equal(runtime.material.pose, undefined);
    assert.equal(runtime.materialId, 1);
    assert.equal(saves.mock.callCount(), 0);
    assert.equal(history(), before);
    const reopened = (await PropertyScene.fromDescriptor(world)).root.meshRuntime;
    assert.equal(reopened.materialId, 1);
    assert.deepEqual([...reopened.material.parameter('tint').value], [1, 0, 0, 1]);
  } finally {
    await db.end();
  }
});

test('nested animated light cubes isolate live changes from overrides, history and sibling placements', async t => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const project = await expectSuccess(request('POST', '/api/projects'));
    const leaf = await createScene(db, 'Beacon');
    const group = await createScene(db, 'Rig');
    const world = await createScene(db, 'Stage');
    for (const asset of [leaf, group, world]) {
      await db.query('insert into folder_items(name,type,item_id,parent_id) values ($1,$2,$3,$4)',
        [asset.name, asset === world ? 'scene' : 'tree-node', asset.id, project.rootFolder]);
    }
    // A legacy shader and saved material have names but no property IDs.
    const properties = [{ name: 'tint', value: { dataType: 'color', value: [1, 0, 0, 1] } }];
    const { rows: [material] } = await db.query(
      "insert into materials(name, shader_id, properties) values ('Signal', 4, $1) returning id, properties",
      [JSON.stringify(properties)],
    );
    const shader = { properties: [{ name: 'tint', dataType: 'color', value: [1, 1, 1, 1] }] };
    t.mock.method(sceneMaterials, 'animatedValues', (slot, id, runtime) =>
      id === material.id && materialFields.materialValues(slot, 4, shader, material.properties, runtime));
    const descriptor = { schemaVersion: 1, frameRate: 30, duration: 2, loop: false, tracks: [{
      id: 'position', kind: 'property',
      target: { nodeId: null, instancePath: [], component: 'Transform', property: 'translate' },
      channels: { x: [{ id: 'start', time: 0, value: 0, interpolation: 'linear' },
        { id: 'end', time: 2, value: 2, interpolation: 'linear' }] },
    }, {
      id: 'alpha', kind: 'property',
      target: { nodeId: null, instancePath: [], component: 'Cube', property: cubeTint },
      channels: { w: [{ id: 'alpha-start', time: 0, value: 0.5, interpolation: 'step' }] },
    }, {
      id: 'red', kind: 'property',
      target: { nodeId: null, instancePath: [], component: 'Light', property: 'color' },
      channels: { x: [{ id: 'red-start', time: 0, value: 0.5, interpolation: 'step' }] },
    }] };
    const { clip } = await expectSuccess(request('POST', '/api/animation-clips', {
      name: 'Flash', parentId: project.rootFolder, projectId: project.id, descriptor,
    }));
    const components = {
      Transform: { translate: [4, 0, 0] }, Light: { color: [1, 1, 1, 1] }, Cube: { materialId: material.id },
      AnimationPlayer: { autoplay: clip.id, speed: 1 },
    };
    for (const [type, props] of Object.entries(components)) {
      await db.query('insert into components(scene_object_id,type,props) values ($1,$2,$3)',
        [leaf.objectId, type, JSON.stringify(props)]);
    }
    const rig = await PropertyScene.fromDescriptor(group);
    await rig.instantiatePrefab(leaf.id, rig.root);
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(group.id, scene.root);
    await scene.instantiatePrefab(group.id, scene.root);
    const [a, b] = scene.root.children.map(root => root.children[0]);
    const settings = node => [node.transformRuntime.position[1], node.lightRuntime.linear,
      node.cubeRuntime.castShadows, node.animationPlayerRuntime.speed];
    const original = settings(b);
    const saved = [3, 0.25, false, 2];
    const reopen = async () => {
      const reloaded = await PropertyScene.fromDescriptor(world);
      return reloaded.root.children.find(n => n.actualNodeId === a.parent.actualNodeId).children[0];
    };
    scene.setTransformAxis(a, 'translate', 1, 3);
    scene.finishPropertyEdits();
    await scene.pendingSaves;
    scene.setComponentProperty(a, editing.lightTarget(a.sceneObject.components.Light, 'linear'), 0.25);
    await scene.pendingSaves;
    cubeControls(a).shadows(false);
    await scene.pendingSaves;
    await playerControls(a).speed(2);
    assert.deepEqual(settings(await reopen()), saved);
    assert.deepEqual(settings(b), original);
    async function menu(type, key, label) {
      const option = scene.getApplyTargets(a, type, key).find(item => item.label === label);
      assert.ok(option, label);
      option.action();
      await scene.pendingSaves;
      await delay(0);
      assert.equal(scene.saveErrors.size, 0);
    }
    await menu('AnimationPlayer', 'speed', 'Apply as override in Rig');
    assert.equal(b.animationPlayerRuntime.speed, 2);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(settings(b), original);
    await menu('Cube', 'castShadows', 'Revert Override');
    assert.equal(a.cubeRuntime.castShadows, true);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(settings(a), saved);

    const history = () => JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
    const before = history();
    const enqueue = scene.saves.enqueue;
    let writes = 0;
    scene.saves.enqueue = (...args) => { writes++; return enqueue.apply(scene.saves, args); };
    const readClip = () => expectSuccess(request('GET', '/api/animation-clips/' + clip.id));
    const persisted = await readClip();
    assert.deepEqual(persisted.descriptor, descriptor);
    const playback = new playbackModule.default(scene.root,
      { find: id => id === clip.id ? { clip: persisted.descriptor } : undefined });
    const graph = new SceneGraph();
    graph.addNode(scene.root.renderNode);
    const frame = ms => playback.frame(ms, graph, async () => {});
    playback.play();
    await frame(0);
    await frame(250);
    assert.equal(playback.warning, '');
    assert.equal(a.transformRuntime.worldMatrix[12], 0.5);
    assert.equal(b.transformRuntime.worldMatrix[12], 0.25);
    // Binding discovery is complete. Steady-state sampling and live writes
    // must not serialize authored state or resolve placement inheritance.
    const probes = [a, b].flatMap(node => [
      t.mock.method(node, 'getTopLevelModifierNode'),
      ...Object.values(node.sceneObject.components).map(props => t.mock.method(props, 'toDescriptor')),
    ]);
    probes.push(t.mock.method(playback, 'compilePlayer'), t.mock.method(playback, 'rebuild'),
      t.mock.method(references, 'descendants'), t.mock.method(inheritance, 'resolveFields'));
    a.transformRuntime.translateBy(1, 2, 0);
    a.lightRuntime.color[1] = 0.125;
    assert.throws(() => a.transformRuntime.translateBy(2, 3, NaN));
    assert.equal(a.transformRuntime.worldMatrix[12], 0.5);
    assert.equal(a.transformRuntime.worldMatrix[13], saved[0] + 2);
    assert.equal(a.light.renderColor[1], 0.125);
    assert.equal(b.light.renderColor[1], 1);
    playback.pause();
    assert.throws(() => { a.animationPlayerRuntime.speed = NaN; });
    assert.throws(() => { a.lightRuntime.color = [0, 0, Infinity]; });
    assert.equal(a.light.renderColor[1], 0.125);
    a.transformRuntime.setPosition(9, 6, 0);
    a.lightRuntime.color = [0, 0.25, 0.75, 1];
    a.lightRuntime.linear = 0.5;
    a.cubeRuntime.castShadows = true;
    a.animationPlayerRuntime.speed = 3;
    const tint = a.cubeRuntime.material.parameter('tint');
    assert.equal(tint, a.cubeRuntime.material.parameter('legacy_tint'));
    tint.value = [0, 1, 0, 0.25];
    await frame(250);
    assert.deepEqual([...a.positionPreview.components[cubeTint]], [0, 1, 0, 0.5]);
    assert.deepEqual([...b.positionPreview.components[cubeTint]], [1, 0, 0, 0.5]);
    assert.deepEqual([...a.light.props.color], [0.5, 0.25, 0.75, 1]);
    assert.deepEqual([...b.light.props.color], [0.5, 1, 1, 1]);
    playback.play();
    await frame(500);
    await frame(750);
    assert.equal(a.transformRuntime.worldMatrix[12], 1.25);
    assert.equal(a.transformRuntime.worldMatrix[13], 6);
    assert.deepEqual(settings(a), [6, 0.5, true, 3]);
    assert.deepEqual(settings(b), original);
    for (const probe of probes) {
      assert.equal(probe.mock.callCount(), 0, probe.name);
      probe.mock.restore();
    }
    playback.seek(0);
    assert.equal(a.animationPlayerRuntime.speed, 2);
    playback.seek(0.5);
    assert.equal(a.animationPlayerRuntime.speed, 3);
    a.animationPlayerRuntime.stop();
    assert.equal(a.transformRuntime.worldMatrix[12], 9);
    assert.equal(a.positionPreview, undefined);
    assert.deepEqual([...tint.value], [0, 1, 0, 0.25]);
    assert.deepEqual([...a.light.props.color], [0, 0.25, 0.75, 1]);
    playback.stop();
    assert.deepEqual(settings(a), saved);
    assert.deepEqual([...a.light.props.color], [1, 1, 1, 1]);
    assert.equal(a.transformRuntime.worldMatrix[12], 4);
    // Live writes after Stop remain local and a new session starts from authored state.
    a.transformRuntime.setPosition(7, 8, 9);
    a.lightRuntime.linear = 0.75;
    a.cubeRuntime.castShadows = true;
    a.animationPlayerRuntime.speed = 4;
    tint.value = [0, 0, 1, 1];
    assert.deepEqual(settings(a), [8, 0.75, true, 4]);
    assert.deepEqual(settings(b), original);
    assert.equal(history(), before);
    assert.equal(writes, 0);
    playback.play();
    assert.deepEqual(settings(a), saved);
    await frame(1000);
    await frame(1250);
    assert.equal(a.transformRuntime.worldMatrix[12], 0.5);
    playback.stop();
    await scene.pendingSaves;
    scene.saves.enqueue = enqueue;
    assert.equal(writes, 0);
    assert.equal(history(), before);
    assert.deepEqual([...tint.value], [1, 0, 0, 1]);
    assert.deepEqual(persisted.descriptor, descriptor);
    assert.deepEqual(await readClip(), persisted);
    assert.deepEqual(material.properties, properties);
    const stored = await db.query('select properties from materials where id = $1', [material.id]);
    assert.deepEqual(stored.rows[0].properties, properties);
    assert.deepEqual([...(await reopen()).cubeRuntime.material.parameter('tint').value], [1, 0, 0, 1]);
    assert.deepEqual(settings(await reopen()), saved);
    await scene.stepSceneHistory('redo');
    assert.deepEqual(settings(await reopen()), [3, 0.25, true, 2]);
    assert.deepEqual(settings(b), original);
  } finally {
    await db.end();
  }
});

function bindingObject(components = {}) {
  const fields = { Transform: {}, AnimationPlayer: { autoplay: 1 },
    ...components };
  return sceneObjectModule.default.fromDescriptor({
    id: 1, name: 'Actor', components: Object.keys(fields),
  }, new Map(Object.entries(fields)));
}

function bindingActor(components) {
  return new SceneNode.default(1, 1, bindingObject(components), {});
}

function bindingTrack(property, axis, value) {
  return { target: clipModule.bind(clipModule.rootPosition, property),
    channels: { [axis]: [{ time: 0, value, interpolation: 'linear' }] } };
}

test('overlapping nested clips release just the contested axis and recover after seeks and revision changes', t => {
  const actor = bindingActor();
  const child = (clipId, time) => ({ kind: 'clip', clipId, time });
  const motion = value => ({ duration: 1, tracks: [bindingTrack('translate', 'x', value)] });
  const clips = mobx.observable.map([
    [1, { duration: 4, tracks: [bindingTrack('translate', 'y', 6)],
      sequence: [child(2, 0), child(2, 0.5), child(3, 1.25)] }],
    [2, motion(20)], [3, motion(30)],
  ], { deep: false });
  const walk = t.mock.method(references, 'descendants');
  const playback = new playbackModule.default(actor, { find: id => ({ clip: clips.get(id) }) });
  playback.play();
  actor.transformRuntime.setPosition(5, 4, 3);
  const verify = (time, x, conflict = false) => {
    playback.seek(time);
    assert.deepEqual([...actor.renderNode.translate], [x, 6, 3]);
    assert.equal(playback.warning, conflict ? '1 conflicting channels left unanimated' : '');
  };
  verify(0, 20);
  verify(0.5, 5, true);
  actor.transformRuntime.setPosition(7, 4, 3);
  verify(1, 20);
  verify(1.25, 7, true);
  verify(1.5, 30);
  verify(3, 7);
  verify(0.75, 7, true);
  verify(1.75, 30);
  mobx.runInAction(() => clips.set(3, motion(40)));
  assert.deepEqual([...actor.renderNode.translate], [40, 6, 3]);
  assert.equal(walk.mock.callCount(), 1);
  playback.stop();
  assert.deepEqual([...actor.renderNode.translate], [0, 0, 0]);
});

test('nested blend playback orders events across a fade and releases inactive channels after seeks', async t => {
  const machine = {
    enabled: true, entry: 'a', states: [{ id: 'a', clipId: 1 }, { id: 'b', clipId: 2 }],
    transitions: [{ from: 'a', to: 'b', fade: 1 }], parameters: [], layers: [{ clipId: 3, weight: 0.5 }],
  };
  const actor = bindingActor({ AnimationPlayer: { autoplay: null, speed: 1, machine } });
  const event = (name, time) => ({ kind: 'event', name, time });
  const clips = [
    { duration: 1, loop: true, tracks: [], sequence: [{ kind: 'clip', time: 0, clipId: 4 }] },
    { duration: 3, tracks: [bindingTrack('translate', 'x', 10)], sequence: [event('enter', 0), event('late', 0.5)] },
    { duration: 3, tracks: [bindingTrack('translate', 'y', 20)], sequence: [event('early', 0.25), event('mid', 1.25)] },
    { duration: 1, tracks: [bindingTrack('translate', 'x', 2)], sequence: [event('exit', 1)] },
  ];
  const walk = t.mock.method(references, 'descendants');
  const playback = new playbackModule.default(actor, { find: id => ({ clip: clips[id - 1] }) });
  const graph = new SceneGraph();
  graph.addNode(actor.renderNode);
  const frame = now => playback.frame(now, graph, async () => {});
  delivered.length = 0;
  playback.play();
  assert.equal(walk.mock.callCount(), 1);
  actor.transformRuntime.setPosition(4, 8, 12);
  await frame(0);
  await frame(1500);
  assert.deepEqual(delivered, ['early', 'exit', 'enter', 'mid', 'late']);
  assert.deepEqual([...actor.renderNode.translate], [6, 14, 12]);
  const snapshot = playback.status(actor.sceneObject.components.AnimationPlayer).pose;
  playback.seek(2);
  assert.deepEqual([...actor.renderNode.translate], [10, 14, 12]);
  actor.transformRuntime.setPosition(5, 6, 7);
  playback.seek(0.5);
  assert.deepEqual([...actor.renderNode.translate], [2, 13, 7]);
  playback.seek(1.5);
  assert.deepEqual([...actor.renderNode.translate], [6, 13, 7]);
  assert.equal(snapshot.parts.length, 2);
  assert.equal(snapshot.parts[0].holdEnd, true);
  assert.equal(snapshot.layers[0].time, 1.5);
  assert.equal(delivered.length, 5);
  assert.equal(walk.mock.callCount(), 1);
  playback.stop();
  assert.equal(playback.sources.size, 0);
  assert.equal(actor.positionPreview, undefined);
  delivered.length = 0;
});

test('paused component replacement reconnects Light channels and emitter scalars to their new owners', t => {
  const node = bindingActor({ Light: {}, ParticleSystem: {} });
  const clip = { duration: 2, tracks: [bindingTrack('color', 'x', 0.5), bindingTrack('emissionRate', 'x', 17)] };
  const playback = new playbackModule.default(node, { find: () => ({ clip }) });
  playback.seek(1);
  const previous = node.lightRuntime;
  const oldLight = node.light;
  const emitter = node.particleSystem;
  const detach = t.mock.method(emitter, 'detachEmitter');
  const compile = t.mock.method(playback, 'compilePlayer');
  const resolve = t.mock.method(references, 'descendants');
  const rebuild = t.mock.method(playback, 'rebuild');
  const { components } = bindingObject({
    Light: { color: [1, 2, 3, 1] }, ParticleSystem: { emissions: { rate: 23 } },
  });
  const replace = (type, component) => {
    if (component) node.sceneObject.components[type] = component;
    else node.sceneObject.removeComponent(type);
    node.syncRenderComponent(type);
  };
  mobx.runInAction(() => {
    replace('Light', components.Light);
    replace('ParticleSystem', components.ParticleSystem);
  });
  assert.equal(rebuild.mock.callCount(), 1);
  assert.equal(node.lightRuntime, components.Light.runtime);
  assert.equal(node.particleRuntime, components.ParticleSystem.emissions.runtime);
  assert.equal(detach.mock.callCount(), 1);
  assert.equal(emitter.renderNode, null);
  assert.equal(emitter.preview, undefined);
  assert.equal(oldLight.renderNode, null);
  assert.equal(oldLight.props, previous);
  const destination = playback.targets.get(node);
  assert.equal(destination.color.base, node.lightColorChannels);
  assert.equal(destination.slots.find(slot => slot.property === 'emissionRate').readScalar(), 23);
  assert.equal(node.particleSystem.preview.emissionRate[0], 17);
  assert.deepEqual([...node.light.renderColor], [0.5, 2, 3, 1]);
  previous.color[1] = 9;
  node.lightRuntime.color[2] = 4;
  assert.deepEqual([...node.light.renderColor], [0.5, 2, 4, 1]);
  assert.equal(rebuild.mock.callCount(), 1);
  mobx.runInAction(() => replace('Light'));
  assert.match(playback.warning, /incompatible/);
  assert.equal(playback.targets.get(node).color, undefined);
  mobx.runInAction(() => replace('Light', components.Light));
  assert.equal(playback.warning, '');
  assert.deepEqual([...node.light.renderColor], [0.5, 2, 4, 1]);
  assert.equal(playback.time, 1);
  assert.equal(compile.mock.callCount(), 0);
  assert.equal(resolve.mock.callCount(), 0);
  playback.stop();
  assert.deepEqual([...node.light.renderColor], [1, 2, 3, 1]);
});

test('paused shader edits rebind both material slots without rebuilding sequences or replaying particles', t => {
  const shaderManager = { shaders: new Map() };
  const { materialManager } = load('src/Renderer/Materials/MaterialManager.ts', {
    '../shaders/descriptors/StandardPbr': load('src/Renderer/shaders/descriptors/StandardPbr.ts'),
    '../../State/SaveQueue': load('src/State/SaveQueue.ts'),
    '../../Animation/Material': materialFields,
    '../shaders/ShaderManager': { shaderManager },
  });
  const { default: MaterialItem } = load('src/Renderer/Materials/MaterialItem.ts', {
    '../../Animation/Material': materialFields,
    '../../State/Entity': load('src/State/Entity.ts'),
    '../ShaderBuilder/Value': load('src/Renderer/ShaderBuilder/Value.ts'),
  });
  const item = new MaterialItem(materialManager, { id: 1, shaderId: 4, name: 'Signal' });
  materialManager.materialItems.set(1, item);
  for (const key of ['resolveParameters', 'animatedValues']) {
    t.mock.method(sceneMaterials, key, materialManager[key].bind(materialManager));
  }
  const refresh = field => {
    shaderManager.shaders.set(4, { descriptor: { properties: field ? [field] : [] } });
    materialManager.refreshShader(4);
  };
  const tint = { name: 'tint', dataType: 'color', value: [1, 0, 0, 1] };
  refresh(tint);
  const node = bindingActor({ Cube: { materialId: 1 }, ParticleSystem: { renderer: { materialId: 1 } } });
  const clip = { duration: 2, tracks: [bindingTrack(cubeTint, 'w', 0.5), bindingTrack(particleTint, 'w', 0.25)] };
  const playback = new playbackModule.default(node, { find: () => ({ clip }) });
  playback.seek(1);
  const [cube, emitter] = tintHandles(node);
  const guards = [[playback, 'compilePlayer'], [playback, 'layout'], [playback.simulation, 'invalidate'],
    [references, 'descendants']].map(([owner, key]) => t.mock.method(owner, key));
  const rebuild = t.mock.method(playback, 'rebuild');
  cube.value = [0, 1, 0, 1];
  assert.equal(rebuild.mock.callCount(), 0);
  const renamed = { ...tint, propertyId: 'legacy_tint', name: 'signal' };
  refresh(renamed);
  assert.equal(rebuild.mock.callCount(), 1);
  assert.equal(node.cubeRuntime.material.parameter('signal'), cube);
  assert.equal(node.particleRuntime.material.parameter('signal'), emitter);
  assert.deepEqual([...node.positionPreview.components[cubeTint]], [0, 1, 0, 0.5]);
  assert.deepEqual([...node.positionPreview.components[particleTint]], [1, 0, 0, 0.25]);
  refresh({ ...renamed, dataType: 'float', value: 1 });
  assert.equal(cube.valid, false);
  assert.equal(emitter.valid, false);
  assert.equal(node.positionPreview, undefined);
  assert.match(playback.warning, /missing/);
  refresh({ ...renamed, value: [0, 0, 1, 1] });
  assert.equal(playback.warning, '');
  assert.equal(playback.time, 1);
  assert.deepEqual([...node.positionPreview.components[cubeTint]], [0, 0, 1, 0.5]);
  assert.deepEqual([...node.positionPreview.components[particleTint]], [0, 0, 1, 0.25]);
  assert.equal(rebuild.mock.callCount(), 3);
  for (const guard of guards) assert.equal(guard.mock.callCount(), 0);
  playback.stop();
  assert.equal(mobx.getObserverTree(item, 'shaderDescriptor').observers?.length ?? 0, 0);
  refresh();
  assert.equal(rebuild.mock.callCount(), 3);
});

test('playback and pinned preview release their binding observers across repeated session switches', async t => {
  const node = bindingActor();
  const clip = { duration: 2, tracks: [bindingTrack('translate', 'x', 8)] };
  const clips = mobx.observable.map([[1, clip]], { deep: false });
  const playback = new playbackModule.default(node, { find: id => ({ clip: clips.get(id) }) });
  const player = node.sceneObject.components.AnimationPlayer;
  const rebuild = t.mock.method(playback, 'rebuild');
  const observers = (owner, key) => mobx.getObserverTree(owner, key).observers?.length ?? 0;
  const idle = observers(player.autoplay, 'value');
  const check = (session, scene) => {
    assert.equal(observers(player.autoplay, 'value'), idle + Number(session));
    assert.equal(observers(clips, 1), Number(scene));
  };
  const preview = { position: [5, 0, 0] };
  const solo = { node, clip, time: 0, overlays: [{ node, preview }] };
  for (let i = 0; i < 3; i++) {
    playback.seek(1);
    check(true, true);
    playback.pin(solo);
    check(true, false);
    const count = rebuild.mock.callCount();
    playback.pin({ ...solo, time: 0.5 });
    await playback.frame(0, { particleSystems: [], updateTransforms() {} }, async () => {});
    assert.equal(node.positionPreview, preview);
    assert.equal(rebuild.mock.callCount(), count);
    if (i !== 1) {
      playback.pin();
      check(true, true);
      assert.equal(node.renderNode.translate[0], 8);
    }
    playback.stop();
    check(false, false);
    assert.equal(node.positionPreview, undefined);
    assert.equal(playback.targets.size, 0);
    assert.equal(playback.sources.size, 0);
    const stopped = rebuild.mock.callCount();
    mobx.runInAction(() => clips.set(1, { ...clip }));
    assert.equal(rebuild.mock.callCount(), stopped);
    playback.pin(solo);
    check(true, false);
    playback.pin();
    check(false, false);
  }
});

test('paused bindings isolate material edits, preserve commands across reparenting and release removed nodes', t => {
  const make = (id, player = false) => {
    const components = new Map([['Transform', {}], ['Cube', { materialId: 1 }]]);
    if (player) components.set('AnimationPlayer', { autoplay: id });
    const object = HeadlessSceneObject.fromDescriptor({ id, name: 'Object' }, components);
    object.components = mobx.observable.object(object.components, {}, { deep: false });
    return new SceneNode.default(id, 1, object, {});
  };
  const root = make(1), left = make(2, true), right = make(3, true);
  root.addNode(left);
  root.addNode(right);
  const target = { component: 'Cube', property: cubeTint, nodeId: null, instancePath: [] };
  const create = value => ({ duration: 4, tracks: [{ target, channels: {
    w: [{ time: 0, value, interpolation: 'linear' }],
  } }] });
  const clips = mobx.observable.map([[2, create(0.5)], [3, create(0.75)]], { deep: false });
  const playback = new playbackModule.default(root, { find: id => ({ clip: clips.get(id) }) });
  playback.seek(1);
  const player = left.sceneObject.components.AnimationPlayer;
  left.animationPlayerRuntime.pause();
  const source = playback.sources.get(player);
  const sibling = playback.targets.get(right);
  const resolve = t.mock.method(references, 'descendants');
  const compile = t.mock.method(playback, 'compilePlayer');
  const rebuild = t.mock.method(playback, 'rebuild');
  const reset = t.mock.method(playback.simulation, 'invalidate');
  const first = left.cubeRuntime.material.parameter('tint');
  first.value = [0, 1, 0, 1];
  assert.equal(rebuild.mock.callCount(), 0);
  mobx.runInAction(() => {
    left.cubeRuntime.materialId = 3;
    left.cubeRuntime.materialId = 2;
  });
  assert.equal(first.valid, false);
  assert.equal(rebuild.mock.callCount(), 1);
  assert.equal(resolve.mock.callCount(), 0);
  assert.equal(reset.mock.callCount(), 0);
  assert.equal(playback.targets.get(right), sibling);
  assert.deepEqual([...left.positionPreview.components[cubeTint]], [2, 0, 0, 0.5]);
  const next = left.cubeRuntime.material.parameter('tint');
  next.value = [0, 1, 0, 1];
  const bound = playback.targets.get(left);
  right.addNode(left);
  assert.equal(compile.mock.callCount(), 0);
  assert.equal(playback.sources.get(player), source);
  assert.equal(playback.targets.get(left), bound);
  assert.equal(left.cubeRuntime.material.parameter('tint'), next);
  assert.equal(playback.status(player).playing, false);
  const walks = resolve.mock.callCount();
  mobx.runInAction(() => clips.set(2, create(0.25)));
  assert.equal(resolve.mock.callCount(), walks);
  assert.equal(compile.mock.callCount(), 1);
  assert.equal(playback.targets.get(right), sibling);
  assert.equal(playback.status(player).playing, false);
  assert.equal(playback.time, 1);
  assert.deepEqual([...left.positionPreview.components[cubeTint]], [0, 1, 0, 0.25]);
  mobx.runInAction(() => {
    left.sceneObject.removeComponent('Cube');
    left.syncRenderComponent('Cube');
  });
  assert.equal(next.valid, false);
  assert.equal(left.positionPreview, undefined);
  assert.match(playback.warning, /missing/);
  mobx.runInAction(() => {
    left.sceneObject.components.Cube = new cubeModule.default({ materialId: 1 });
    left.syncRenderComponent('Cube');
  });
  assert.equal(playback.warning, '');
  assert.deepEqual([...left.positionPreview.components[cubeTint]], [1, 0, 0, 0.25]);
  const handle = left.cubeRuntime.material.parameter('tint');
  Scene.prototype.indexSubtree.call({ placements: new Map() }, left, false);
  left.detachSelf();
  assert.equal(handle.valid, false);
  assert.equal(left.cubeRuntime.material.parameter('tint'), undefined);
  assert.equal(left.positionPreview, undefined);
  assert.equal(playback.sources.has(player), false);
  assert.equal(playback.targets.has(left), false);
  const count = rebuild.mock.callCount();
  mobx.runInAction(() => clips.set(2, create(0.1)));
  assert.equal(rebuild.mock.callCount(), count);
  playback.stop();
  right.cubeRuntime.materialId = 2;
  assert.equal(rebuild.mock.callCount(), count);
});

test('playback releases a duplicate address and rebinds when it becomes unique again', () => {
  const root = bindingActor();
  const child = () => new SceneNode.default(2, 1, HeadlessSceneObject.fromDescriptor(
    { id: 2, name: 'Child' }, new Map([['Transform', {}]])), {});
  const first = child();
  const second = child();
  root.addNode(first);
  const track = bindingTrack('translate', 'x', 9);
  track.target.nodeId = 2;
  const clip = { duration: 4, tracks: [track, bindingTrack('translate', 'y', 5)] };
  const playback = new playbackModule.default(root, { find: () => ({ clip }) });
  playback.seek(1);
  assert.equal(first.renderNode.translate[0], 9);
  root.addNode(second);
  assert.match(playback.warning, /ambiguous/);
  assert.equal(first.renderNode.translate[0], 0);
  assert.equal(second.renderNode.translate[0], 0);
  assert.equal(root.renderNode.translate[1], 5);
  root.removeNode(first);
  assert.equal(playback.warning, '');
  assert.equal(second.renderNode.translate[0], 9);
  playback.stop();
});

test('nested clip replacement recovers missing tracks and respects prefab addresses while paused', t => {
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Player' }, new Map([
    ['Transform', {}], ['AnimationPlayer', { autoplay: 1 }],
  ]));
  const root = new SceneNode.default(1, 1, object, {});
  const child = new SceneNode.default(2, 1, HeadlessSceneObject.fromDescriptor({ id: 2, name: 'Child' },
    new Map([['Transform', {}]])), {});
  root.addNode(child);
  const target = { ...clipModule.rootPosition, nodeId: 2 };
  const nested = { duration: 4, tracks: [{ target, channels: { x: [{ time: 0, value: 9 }] } }] };
  const clips = mobx.observable.map([[1, { duration: 4, tracks: [], sequence: [{ kind: 'clip', time: 0, clipId: 2 }] }]],
    { deep: false });
  const playback = new playbackModule.default(root, { find: id => ({ clip: clips.get(id) }) });
  playback.seek(1);
  assert.match(playback.warning, /missing/);
  const compile = t.mock.method(playback, 'compilePlayer');
  const walk = t.mock.method(references, 'descendants');
  const rebuild = t.mock.method(playback, 'rebuild');
  mobx.runInAction(() => clips.set(3, nested));
  assert.equal(rebuild.mock.callCount(), 0);
  mobx.runInAction(() => clips.set(2, nested));
  assert.equal(compile.mock.callCount(), 1);
  // The first reachable track needs an address map. Later revisions reuse it.
  assert.equal(walk.mock.callCount(), 1);
  assert.equal(child.renderNode.translate[0], 9);
  const revised = { duration: 4, tracks: [{ target, channels: { x: [{ time: 0, value: 7 }] } }] };
  mobx.runInAction(() => clips.set(2, revised));
  assert.equal(child.renderNode.translate[0], 7);
  assert.equal(compile.mock.callCount(), 2);
  assert.equal(walk.mock.callCount(), 1);
  child.transformRuntime.setPosition(3, 0, 0);
  mobx.runInAction(() => { child.modifierNode = { id: 19 }; });
  assert.equal(child.renderNode.translate[0], 3);
  assert.match(playback.warning, /missing/);
  mobx.runInAction(() => { child.modifierNode = undefined; });
  assert.equal(child.renderNode.translate[0], 7);
  assert.equal(compile.mock.callCount(), 2);
  assert.ok(walk.mock.callCount() > 1);
  const walks = walk.mock.callCount();
  mobx.runInAction(() => clips.delete(2));
  assert.equal(compile.mock.callCount(), 3);
  assert.equal(walk.mock.callCount(), walks);
  assert.equal(child.renderNode.translate[0], 3);
  playback.stop();
  const count = rebuild.mock.callCount();
  mobx.runInAction(() => clips.set(2, nested));
  assert.equal(rebuild.mock.callCount(), count);
});

test('pinned preview drops removed overlays even when the selected clip is unchanged', async () => {
  const make = id => new SceneNode.default(id, 1, HeadlessSceneObject.fromDescriptor({ id, name: 'Node' },
    new Map([['Transform', {}], ['AnimationPlayer', { autoplay: null }]])), {});
  const root = make(1), child = make(2);
  root.addNode(child);
  const playback = new playbackModule.default(root, {});
  const clip = { duration: 1, tracks: [] };
  const preview = { position: [4, 5, 6] };
  playback.pin({ node: root, clip, time: 0, overlays: [{ node: child, preview }] });
  await playback.frame(0, { particleSystems: [], updateTransforms() {} }, async () => {});
  assert.equal(child.positionPreview, preview);
  child.detachSelf();
  playback.pin({ node: root, clip, time: 0, overlays: [] });
  assert.equal(child.positionPreview, undefined);
  playback.pin();
  assert.equal(playback.targets.size, 0);
});

test('paused blends resample only changed destinations and keep live fallback channels current', async t => {
  const machine = {
    enabled: true, entry: 'a', states: [{ id: 'a', clipId: 1 }], transitions: [], parameters: [],
    layers: [{ clipId: 2, weight: 0.5 }],
  };
  const components = { AnimationPlayer: { autoplay: null, machine },
    Light: { linear: 2 }, Cube: { materialId: 1 } };
  const actor = bindingActor(components);
  const sibling = new SceneNode.default(2, 1, bindingObject(components), {});
  actor.addNode(sibling);
  const layer = { duration: 2, tracks: [
    bindingTrack('translate', 'x', 8), bindingTrack('linear', 'x', 4), bindingTrack(cubeTint, 'w', 0),
  ] };
  const clips = mobx.observable.map([[1, { duration: 2, tracks: [] }], [2, layer]], { deep: false });
  const playback = new playbackModule.default(actor, { find: id => ({ clip: clips.get(id) }) });
  const graph = new SceneGraph();
  graph.addNode(actor.renderNode);
  const frame = () => playback.frame(0, graph, async () => assert.fail('Unexpected simulation step'));
  playback.seek(0.5);
  await frame();
  const tint = actor.cubeRuntime.material.parameter('tint');
  const sample = t.mock.method(clipModule, 'sample');
  const submit = t.mock.method(actor, 'setPositionPreview');
  const untouched = t.mock.method(sibling, 'setPositionPreview');
  const rebuild = t.mock.method(playback, 'rebuild');
  await frame();
  assert.equal(submit.mock.callCount(), 0);
  actor.transformRuntime.setPosition(0, 5, 6);
  tint.value = [0, 1, 0, 1];
  await frame();
  assert.equal(sample.mock.callCount(), 0);
  assert.deepEqual([...actor.renderNode.translate], [4, 5, 6]);
  assert.deepEqual([...actor.positionPreview.components[cubeTint]], [0, 1, 0, 0.5]);
  assert.equal(submit.mock.callCount(), 1);
  actor.transformRuntime.setPosition(2, 5, 6);
  actor.lightRuntime.linear = 6;
  tint.value = [0, 1, 0, 0.5];
  await frame();
  assert.equal(sample.mock.callCount(), 3);
  assert.deepEqual([...actor.renderNode.translate], [5, 5, 6]);
  assert.equal(actor.light.props.linear, 5);
  assert.deepEqual([...actor.positionPreview.components[cubeTint]], [0, 1, 0, 0.25]);
  assert.equal(sibling.light.props.linear, 3);
  assert.equal(untouched.mock.callCount(), 0);
  assert.equal(rebuild.mock.callCount(), 0);
  await frame();
  assert.equal(sample.mock.callCount(), 3);
  assert.equal(submit.mock.callCount(), 2);
  mobx.runInAction(() => clips.set(2, { duration: 2, tracks: [bindingTrack('translate', 'x', 10)] }));
  assert.equal(actor.renderNode.translate[0], 6);
  assert.equal(actor.light.props.linear, 6);
  assert.equal(actor.positionPreview.components[cubeTint], undefined);
  playback.stop();
});

test('paused frames preserve emitter order and replay only when membership or seed order changes', async () => {
  const actor = bindingActor();
  const clip = { duration: 2, tracks: [] };
  const playback = new playbackModule.default(actor, { find: () => ({ clip }) });
  const seeds = [];
  const emitter = name => ({ resetSimulation(random) { seeds.push([name, random.seed]); } });
  const a = emitter('a'), b = emitter('b'), c = emitter('c');
  const particleSystems = new Set([a, b]);
  const graph = { particleSystems, updateTransforms() {} };
  let steps = 0;
  const frame = () => playback.frame(0, graph, async () => { steps++; });
  playback.seek(0.25);
  await frame();
  const snapshot = playback.emitters;
  await frame();
  assert.equal(playback.emitters, snapshot);
  assert.equal(steps, 16);
  particleSystems.delete(a);
  particleSystems.add(a);
  await frame();
  assert.equal(steps, 32);
  particleSystems.delete(a);
  particleSystems.add(c);
  await frame();
  assert.equal(steps, 48);
  assert.deepEqual(seeds, [['a', 1], ['b', 2], ['b', 1], ['a', 2], ['b', 1], ['c', 2]]);
  particleSystems.clear();
  await frame();
  assert.equal(playback.emitters.length, 0);
  playback.stop();
});

test('repeated evaluation reuses rows, keeps paused live channels current and releases old masks', async t => {
  const object = HeadlessSceneObject.fromDescriptor({ id: 1, name: 'Reuse' }, new Map([
    ['Transform', { translate: [1, 2, 3] }], ['Cube', { materialId: 1 }],
    ['AnimationPlayer', { autoplay: 1 }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const key = (time, value) => ({ time, value, interpolation: 'linear' });
  const track = (property, axis) => ({
    target: clipModule.bind(clipModule.rootPosition, property),
    channels: { [axis]: [key(0, 0), key(2, 2)] },
  });
  const clips = [
    { duration: 2, tracks: [track('translate', 'x'), track('rotate', 'z'), track(cubeTint, 'w')] },
    { duration: 2, tracks: [track('translate', 'y'), track('scale', 'x')] },
  ];
  const playback = new playbackModule.default(node, { find: id => ({ clip: clips[id - 1] }) });
  const frame = () => playback.frame(0, { particleSystems: [], updateTransforms() {} }, async () => {});
  playback.seek(0.25);
  const preview = node.positionPreview;
  const position = preview.position, tint = preview.components[cubeTint];
  const sample = t.mock.method(clipModule, 'sample');
  const submit = t.mock.method(node, 'setPositionPreview');
  const observed = [];
  const dispose = mobx.autorun(() => {
    const pose = playback.pose(node);
    if (pose) observed.push([...pose.position]);
  });
  t.after(dispose);
  await frame();
  playback.seek(0.25);
  assert.equal(sample.mock.callCount(), 0);
  assert.equal(submit.mock.callCount(), 0);
  playback.apply(0.5, true);
  playback.seek(0.5);
  assert.equal(sample.mock.callCount(), 3);
  assert.equal(submit.mock.callCount(), 1);
  assert.equal(node.positionPreview, preview);
  assert.equal(preview.components[cubeTint], tint);
  assert.equal(tint[3], 0.5);
  assert.equal(preview.position, position);
  assert.equal(node.renderNode.translate[0], 0.5);
  const live = node.transformRuntime;
  live.setPosition(7, 8, 9);
  live.setRotation(1, 2, 3);
  node.cubeRuntime.material.parameter('tint').value = [0, 1, 0, 1];
  await frame();
  assert.equal(sample.mock.callCount(), 3);
  assert.deepEqual(observed.at(-1), [0.5, 8, 9]);
  assert.deepEqual([...tint], [0, 1, 0, 0.5]);
  node.animationPlayerRuntime.play(2);
  assert.equal(node.positionPreview.positionMask, 2);
  assert.deepEqual([...node.renderNode.translate], [7, 0, 9]);
  assert.deepEqual([...node.renderNode.angles], [1, 2, 3]);
  assert.equal(node.positionPreview.components[cubeTint], undefined);
  assert.equal(node.positionPreview.materialMasks, undefined);
  assert.equal(node.renderNode.scale[0], 0);
  node.animationPlayerRuntime.stop();
  assert.equal(node.positionPreview, undefined);
  assert.deepEqual([...node.renderNode.scale], [1, 1, 1]);
  assert.deepEqual([...node.renderNode.translate], [7, 8, 9]);
  playback.stop();
});

test('paused particle replay publishes the final pose to the Inspector once, including live channels', async t => {
  // Capture the same read-only context the Inspector receives. Run its render
  // under MobX tracking without mounting the editor or the viewport.
  let SceneValues;
  load('src/AnimationEditor/AnimationDock.tsx', {
    react: { default: require('react'), useContext: () => null, useState: () => [0], useEffect() {} },
    'mobx-react-lite': { observer(component) {
      if (component.name === 'SceneValues') SceneValues = component;
      return component;
    } },
    '../Animation/Bindings': bindingModule,
    '../Renderer/Math': load('src/Renderer/Math.ts', { 'wgpu-matrix': matrix }),
    '../Animation/Clip': clipModule,
    '../Renderer/Types': rendererTypes,
  });
  const object = sceneObjectModule.default.fromDescriptor({
    id: 1, name: 'Emitter', components: ['Transform', 'ParticleSystem', 'AnimationPlayer'],
  }, new Map([
    ['Transform', {}], ['ParticleSystem', { renderer: { materialId: 1 } }],
    ['AnimationPlayer', { autoplay: 1 }],
  ]));
  const node = new SceneNode.default(1, 1, object, {});
  const graph = new SceneGraph();
  graph.addNode(node.renderNode);
  assert.equal(graph.particleSystems.size, 1);
  const clip = { duration: 2, loop: true, tracks: [
    { target: clipModule.rootPosition, channels: { x: [{ time: 0, value: 4, interpolation: 'step' }] } },
    { target: clipModule.bind(clipModule.rootPosition, particleTint),
      channels: { w: [{ time: 0, value: 0.5, interpolation: 'step' }] } },
  ] };
  const playback = new playbackModule.default(node, { find: () => ({ clip }) });
  playback.seek(0.5);
  const frames = [];
  t.after(mobx.autorun(() => {
    frames.push(SceneValues({ node, playback }).props.value);
  }));
  const initial = frames.at(-1);
  assert.equal(initial[particleTint].readOnly, true);
  assert.deepEqual([...initial.translate.values], [4, 0, 0]);
  node.transformRuntime.setPosition(9, 2, 3);
  node.particleRuntime.material.parameter('tint').value = [0, 1, 0, 1];
  let ticks = 0;
  const frame = () => playback.frame(100, graph, async () => { ticks++; });
  await frame();
  assert.equal(ticks, 31);
  assert.deepEqual([...node.renderNode.translate], [4, 2, 3]);
  assert.deepEqual([...frames.at(-1).translate.values], [4, 2, 3]);
  assert.deepEqual([...frames.at(-1)[particleTint].values], [0, 1, 0, 0.5]);
  assert.deepEqual([...initial.translate.values], [4, 0, 0]);
  assert.equal(frames.length, 2);
  await frame();
  assert.equal(frames.length, 2);
  assert.equal(ticks, 31);
  playback.stop();
  assert.equal(frames.at(-1), null);
});

test('camera presence, nested clip inheritance, validation, history and runtime isolation', async t => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const leaf = await createScene(db, 'Lens');
    const outer = await createScene(db, 'Rig');
    const world = await createScene(db, 'Studio');
    const base = await PropertyScene.fromDescriptor(leaf);
    const { cameraProperties } = componentDefinitions;
    const standalone = await PropertyScene.fromDescriptor(await createScene(db, 'Standalone'));
    const child = await standalone.addChild({ type: 'Camera', props: new cameraModule.default() },
      'Camera', standalone.root);
    assert.ok(child.sceneObject.components.Transform);
    assert.equal(child.cameraRuntime.nearClip, 0.1);
    const lens = child.sceneObject.components.Camera;
    standalone.setComponentProperty(child, editing.cameraTarget(lens, 'fieldOfView'), 52);
    await standalone.pendingSaves;
    assert.equal(child.cameraRuntime.fieldOfView, 52);
    const copy = await standalone.addChild({ type: 'Camera', props: new cameraModule.default(lens.toDescriptor(false)) },
      'Copy', standalone.root);
    assert.equal(copy.cameraRuntime.fieldOfView, 52);
    assert.deepEqual([...standalone.cameraPlacements], [child, copy]);
    copy.cameraRuntime.fieldOfView = 70;
    assert.equal(child.cameraRuntime.fieldOfView, 52);
    const index = new references.SceneReferenceIndex(references.descendants(base.root, false));
    const binding = index.bind({ instancePath: [], nodeId: null }, node => !!node.cameraRuntime);
    assert.equal(binding.status, 'incompatible');
    assert.equal(base.root.cameraRuntime, undefined);
    assert.equal(base.cameraPlacements.size, 0);
    const settings = cameraProperties.decode();
    await base.setComponentPresence(base.root, 'Camera', settings);
    assert.equal(base.root.cameraRuntime.fieldOfView, 45);
    assert.deepEqual([...base.cameraPlacements], [base.root]);
    assert.equal(binding.status, 'resolved');
    await base.stepSceneHistory('undo');
    assert.equal(binding.status, 'incompatible');
    assert.equal(base.root.cameraRuntime, undefined);
    assert.equal(base.cameraPlacements.size, 0);
    await base.stepSceneHistory('redo');
    assert.equal(base.root.cameraRuntime.farClip, 1000);
    assert.ok(base.cameraPlacements.has(base.root));
    assert.equal(binding.status, 'resolved');
    const url = '/api/scene-objects/' + leaf.objectId + '/components/Camera';
    for (const patch of [{ exposureMode: 'Invalid' }, { whiteBalanceK: 1999 }, { tint: 101 },
      { toneMapping: 'Unknown' }, { exposureEV: -17 }, { colorPipeline: 'Unknown' }, { nearClip: -1 }, { nearClip: 5, farClip: 5 },
      { projection: 'Invalid' }, { fieldOfView: 180 }, { orthographicSize: 0 }, { nearClip: null }, { extra: true }]) {
      assert.equal((await request('PATCH', url, { ...settings, ...patch })).status, 422);
    }
    const edit = async (node, key, value) => {
      node.scene.setComponentProperty(node, editing.cameraTarget(node.sceneObject.components.Camera, key), value);
      await node.scene.pendingSaves;
      assert.deepEqual([...node.scene.saveErrors.values()], []);
    };
    const rig = await PropertyScene.fromDescriptor(outer);
    await rig.instantiatePrefab(leaf.id, rig.root);
    await edit(rig.root.children[0], 'farClip', 100);
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(outer.id, scene.root);
    await scene.instantiatePrefab(outer.id, scene.root);
    const [first, sibling] = scene.root.children.map(n => n.children[0]);
    const nested = new references.SceneReferenceIndex(references.descendants(scene.root, false));
    const candidate = nested.repair(first, node => !!node.cameraRuntime);
    const selected = nested.bind(candidate, node => !!node.cameraRuntime);
    const live = selected.node.cameraRuntime;
    const lookup = t.mock.method(nested, 'lookup');
    const walk = t.mock.method(references, 'descendants');
    const view = { lens: {}, setPose(pose) { this.pose = pose; } };
    const historySize = scene.sceneUndo.length;
    first.parent.transformRuntime.enabled = false;
    assert.equal(live.prepareView(view), false);
    const cameras = scene.cameraPlacements;
    assert.equal(cameras.size, 2);
    assert.ok(cameras.has(first) && cameras.has(sibling));
    assert.equal(selected.status, 'inactive');
    assert.equal(sibling.active, true);
    first.parent.transformRuntime.enabled = true;
    assert.equal(selected.status, 'resolved');
    assert.equal(selected.node.cameraRuntime, first.cameraRuntime);
    for (let frame = 0; frame < 100; frame++) {
      assert.equal(scene.cameraPlacements, cameras);
      assert.equal(live.prepareView(view), true);
    }
    assert.equal(view.pose, live);
    assert.equal(view.lens.far, 100);
    assert.equal(walk.mock.callCount(), 0);
    assert.equal(lookup.mock.callCount(), 0);
    assert.equal(scene.sceneUndo.length, historySize);
    assert.equal(live.farClip, 100);
    const modifier = first.getTopLevelModifierNode().modifierNode;
    for (const value of [{ exposureMode: 1 }, { whiteBalanceK: 12001 }, { tint: -101 },
      { toneMapping: 1 }, { exposureEV: 16.1 }, { colorPipeline: 1 }, { nearClip: 150 }, { projection: 'Bad' }, { fieldOfView: -2 }]) {
      const result = await request('PUT', '/api/node-modifications', {
        sceneId: world.id, modifierNodeId: modifier.id, pathId: first.getPathId(modifier),
        change: { key: 'Camera', previous: null, value, target: { nodeId: first.id, sceneId: first.sceneId } },
      });
      assert.equal(result.status, 422);
    }
    assert.equal(live.colorPipeline, 'Legacy');
    await edit(first, 'colorPipeline', 'Linear HDR');
    assert.equal(live.colorPipeline, 'Linear HDR');
    assert.equal(sibling.cameraRuntime.colorPipeline, 'Legacy');
    assert.deepEqual(structuredClone(first.sceneObject.components.Camera.toDescriptor(true)),
      { colorPipeline: 'Linear HDR' });
    await edit(first, 'exposureMode', 'Automatic');
    assert.equal(live.exposureMode, 'Automatic');
    assert.equal(sibling.cameraRuntime.exposureMode, 'Manual');
    await edit(first, 'toneMapping', 'Reinhard Shoulder');
    assert.equal(live.toneMapping, 'Reinhard Shoulder');
    assert.equal(sibling.cameraRuntime.toneMapping, 'None');
    await edit(first, 'whiteBalanceK', 3000);
    await edit(first, 'tint', 8.5);
    assert.equal(sibling.cameraRuntime.whiteBalanceK, 6500);
    assert.equal(sibling.cameraRuntime.tint, 0);
    await edit(first, 'exposureEV', -1.5);
    assert.equal(live.exposureEV, -1.5);
    assert.equal(sibling.cameraRuntime.exposureEV, 0);
    const restored = await PropertyScene.fromDescriptor(world);
    const restoredCamera = restored.root.children.find(n => n.children[0].cameraRuntime.colorPipeline === 'Linear HDR')
      .children[0].cameraRuntime;
    assert.equal(restoredCamera.exposureMode, 'Automatic');
    assert.equal(restoredCamera.whiteBalanceK, 3000);
    assert.equal(restoredCamera.tint, 8.5);
    assert.equal(restoredCamera.exposureEV, -1.5);
    assert.equal(restoredCamera.toneMapping, 'Reinhard Shoulder');
    const pipelines = restored.root.children.map(n => n.children[0].cameraRuntime.colorPipeline);
    assert.deepEqual(pipelines.sort(), ['Legacy', 'Linear HDR']);
    const undoCount = scene.sceneUndo.length;
    live.exposureMode = 'Manual';
    assert.throws(() => { live.exposureMode = 'Bad'; });
    live.toneMapping = 'None';
    assert.throws(() => { live.toneMapping = 'Unknown'; });
    live.whiteBalanceK = 12000;
    live.tint = -100;
    assert.throws(() => { live.tint = NaN; });
    assert.throws(() => { live.whiteBalanceK = 12001; });
    live.exposureEV = 2;
    for (const invalid of [-17, 16.1, NaN, Infinity]) assert.throws(() => { live.exposureEV = invalid; });
    const sample = [-2];
    first.setPositionPreview({ position: [0, 0, 0], components: { exposureEV: sample } });
    const output = { lens: {}, setPose(_, gain) { this.gain = gain; } };
    live.prepareView(output);
    assert.equal(output.gain, 0.25);
    sample[0] = 1;
    live.prepareView(output);
    assert.equal(output.gain, 2);
    first.setPositionPreview();
    live.prepareView(output);
    assert.equal(output.gain, 4);
    assert.equal(scene.sceneUndo.length, undoCount);
    live.colorPipeline = 'Legacy';
    assert.throws(() => { live.colorPipeline = 'Unknown'; });
    scene.root.resetRuntime();
    assert.equal(live.exposureEV, -1.5);
    assert.equal(live.exposureMode, 'Automatic');
    assert.equal(live.whiteBalanceK, 3000);
    assert.equal(live.tint, 8.5);
    await scene.stepSceneHistory('undo');
    await scene.stepSceneHistory('undo');
    assert.equal(live.tint, 0);
    await scene.stepSceneHistory('undo');
    assert.equal(live.whiteBalanceK, 6500);
    assert.equal(live.exposureEV, 0);
    assert.equal(live.toneMapping, 'Reinhard Shoulder');
    await scene.stepSceneHistory('undo');
    assert.equal(live.toneMapping, 'None');
    await scene.stepSceneHistory('redo');
    assert.equal(live.toneMapping, 'Reinhard Shoulder');
    await scene.stepSceneHistory('undo');
    assert.equal(live.colorPipeline, 'Linear HDR');
    await scene.stepSceneHistory('undo');
    assert.equal(live.exposureMode, 'Manual');
    await scene.stepSceneHistory('undo');
    assert.equal(live.colorPipeline, 'Legacy');
    await edit(first, 'nearClip', 50);
    assert.equal(live.nearClip, 50);
    assert.equal(sibling.cameraRuntime.nearClip, 0.1);
    const count = scene.sceneUndo.length;
    live.fieldOfView = 78;
    assert.throws(() => { live.farClip = 42; });
    assert.equal(scene.sceneUndo.length, count);
    assert.deepEqual(structuredClone(first.sceneObject.components.Camera.toDescriptor(true)), { nearClip: 50 });
    scene.root.resetRuntime();
    assert.equal(live.fieldOfView, 45);
    await scene.stepSceneHistory('undo');
    assert.equal(live.nearClip, 0.1);
    await scene.stepSceneHistory('redo');
    assert.equal(live.nearClip, 50);
    await edit(first, 'fieldOfView', 60);
    const actions = scene.getApplyTargets(first, 'Camera', 'fieldOfView');
    actions.find(a => a.label === 'Apply as override in Rig').action();
    await scene.pendingSaves;
    await delay(0);
    assert.equal(sibling.cameraRuntime.fieldOfView, 60);
    await scene.stepSceneHistory('undo');
    assert.equal(sibling.cameraRuntime.fieldOfView, 45);
    await edit(rig.root.children[0], 'farClip', 25);
    const reopened = await PropertyScene.fromDescriptor(world);
    const camera = reopened.root.children.map(n => n.children[0]).find(n => n.sceneObject.components.Camera.nearClip.override);
    assert.equal(camera.cameraRuntime.farClip, 25);
    assert.equal(camera.cameraRuntime.nearClip, 0.1);
    assert.equal(camera.sceneObject.components.Camera.nearClip.get(), 50);
    await edit(camera, 'nearClip', 10);
    assert.equal(camera.cameraRuntime.nearClip, 10);
    await base.setComponentPresence(base.root, 'Camera', null);
    assert.equal(base.root.cameraRuntime, undefined);
    assert.equal(base.cameraPlacements.size, 0);
    await base.stepSceneHistory('undo');
    assert.equal(base.root.cameraRuntime.fieldOfView, 45);
  } finally {
    await db.end();
  }
});

test('closed scene references follow nested edits atomically with guarded history', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const source = await createScene(db, 'Camera rig');
    const socket = await createScene(db, 'Mount');
    const middle = await createScene(db, 'Vehicle');
    const world = await createScene(db, 'Closed world');
    const other = await createScene(db, 'Unrelated');
    const place = async (parent, sub) => (await expectSuccess(request('POST', `/api/tree-nodes/${parent.id}`, {
      ...ordinaryParent(parent.rootNodeId), subSceneId: sub.id,
    }))).root.id;
    const mount = await place(source, socket);
    const first = await place(middle, source);
    const second = await place(middle, source);
    const outer = await place(world, middle);
    const scene = await PropertyScene.fromDescriptor(source);
    const child = await scene.addChild({ type: 'Camera', props: new cameraModule.default() }, 'Camera', scene.root);
    const address = (instancePath, nodeId = child.id) => ({ instancePath, nodeId });
    const initialHandle = child.cameraRuntime;
    const preview = scene.references.track([scene.root], address([]));
    const session = new playbackModule.default(scene.root, {});
    session.seek(0);
    assert.ok(session.setActiveCamera(child));
    function checkShot() {
      const placement = preview.current.node;
      assert.equal(session.activeCamera, placement);
      assert.equal(session.outputCameraRuntime, placement?.cameraRuntime);
      if (placement) {
        assert.ok(scene.cameraPlacements.has(placement));
        assert.equal(placement.sceneObject.id, child.sceneObject.id);
        assert.deepEqual(preview.current.address, references.referenceFor(scene.root, placement));
      }
    }
    const initial = address([outer, second]);
    const unrelated = address([], null);
    for (const [id, ref] of [[middle.id, address([first])], [world.id, initial]]) {
      await expectSuccess(request('PATCH', `/api/scenes/${id}/default-camera`, { address: ref, expectedRevision: 0 }));
    }
    async function verify(owner, expected, revision, invalidations = revision) {
      const { rows: [saved] } = await db.query(`
        select default_camera as address, default_camera_revision as revision,
          (select count(*)::int from fixture_invalidations where scene_id=$1) as invalidations
        from scenes where id=$1`, [owner.id]);
      assert.deepEqual(saved, { address: expected, revision: revision + (owner === other ? 0 : 1), invalidations });
    }
    const destination = scene.root.children.find(node => node.actualNodeId === mount);
    await db.query('insert into fixture_rejections(scene_id) values ($1)', [world.id]);
    await assert.rejects(scene.moveNode(child, destination));
    await verify(middle, address([first]), 0);
    await verify(world, initial, 0);
    assert.equal(child.parent, scene.root);
    assert.equal((await db.query('select parent_node_id from tree_nodes where id=$1', [child.id])).rows[0].parent_node_id,
      source.rootNodeId);
    await db.query('delete from fixture_rejections where scene_id=$1', [world.id]);
    await scene.moveNode(child, destination);
    checkShot();
    assert.equal(preview.current.node, child);
    const attached = address([outer, second, mount]);
    await verify(middle, address([first, mount]), 1);
    await verify(world, attached, 1);
    async function step(direction) {
      await scene.stepSceneHistory(direction);
      checkShot();
      assert.equal(scene.saveErrors.has('scene-history'), false, scene.saveErrors.get('scene-history'));
    }
    await step('undo');
    await verify(world, initial, 2);
    await step('redo');
    await verify(world, attached, 3);
    await step('undo');
    await verify(world, initial, 4);

    const { rows: [{ id }] } = await db.query(
      "insert into folder_items(name, type) values ('Reference conversion', 'folder') returning id");
    await scene.createPrefab(child, { id, items: [], addItem(item) { this.items.push(item); } });
    const modifier = scene.root.children.find(node => node.actualNodeId !== mount).actualNodeId;
    checkShot();
    assert.equal(initialHandle.active, false);
    assert.notEqual(preview.current.node, child);
    assert.equal(preview.current.node.actualNodeId, modifier);
    const converted = address([outer, second, modifier], child.id ^ modifier);
    await verify(world, converted, 5);
    const reopened = await PropertyScene.fromDescriptor(world);
    assert.equal(reopened.defaultCameraStatus, 'resolved');
    const index = new references.SceneReferenceIndex(references.descendants(reopened.root, false));
    const placement = index.resolve(converted).node;
    assert.equal(reopened.defaultCameraNode, placement);
    assert.ok(reopened.cameraPlacements.has(placement));
    assert.equal(placement.parent.actualNodeId, second);
    assert.equal(placement.sceneObject.id, child.sceneObject.id);
    await step('undo');
    await verify(world, initial, 6);
    await step('redo');
    await verify(world, converted, 7);
    await reopened.refreshCachedSelections();
    assert.ok(!reopened.cameraPlacements.has(placement));
    assert.ok(reopened.cameraPlacements.has(reopened.defaultCameraNode));
    assert.equal(reopened.defaultCameraNode.parent.actualNodeId, second);
    await step('undo');
    const target = scene.root.children.find(node => node.id === child.id);
    await scene.deleteNode(target);
    checkShot();
    assert.equal(preview.current.status, 'missing');
    await verify(world, null, 9);
    await reopened.refreshCachedSelections();
    assert.equal(reopened.defaultCameraStatus, 'unassigned');
    await step('undo');
    assert.equal(preview.current.node.id, child.id);
    await verify(world, initial, 10);
    await reopened.refreshCachedSelections();
    assert.equal(reopened.defaultCameraNode.parent.actualNodeId, second);
    await step('redo');
    assert.equal(preview.current.status, 'missing');
    session.stop();
    preview.dispose();
    assert.equal(scene.references.entries.size, 0);
    await verify(world, null, 11);
    await db.query('update scenes set default_camera=$2, default_camera_revision=default_camera_revision+1 where id=$1',
      [world.id, unrelated]);
    await scene.stepSceneHistory('undo');
    assert.match(scene.saveErrors.get('scene-history'), /reference changed/i);
    await verify(world, unrelated, 12, 11);
    await verify(middle, null, 11);
    await verify(other, null, 0);
    assert.equal((await db.query('select id from tree_nodes where id=$1', [child.id])).rowCount, 0);
  } finally {
    await db.end();
  }
});

test('scene default camera selects one placement, rejects stale writes and follows scene history', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const world = await createScene(db, 'Camera choices');
    const source = await createScene(db, 'Rig');
    const sourceScene = await PropertyScene.fromDescriptor(source);
    await sourceScene.setComponentPresence(sourceScene.root, 'Camera', componentDefinitions.cameraProperties.decode());
    await sourceScene.setDefaultCamera(sourceScene.root);
    assert.equal(sourceScene.defaultCameraStatus, 'resolved');
    assert.equal(references.referenceKey(sourceScene.defaultCamera), '[[],null]');
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(source.id, scene.root);
    await scene.instantiatePrefab(source.id, scene.root);
    const [first, second] = scene.root.children;
    assert.equal(scene.defaultCameraStatus, 'unassigned');
    const url = `/api/scenes/${world.id}/default-camera`;
    for (const address of [{ instancePath: [], nodeId: null }, { instancePath: [1], nodeId: null },
      { instancePath: [], nodeId: first.id }, { instancePath: 'bad', nodeId: 1 }]) {
      assert.equal((await request('PATCH', url, { address, expectedRevision: 0 })).status, 422);
    }
    const stale = await PropertyScene.fromDescriptor(world);
    await scene.setDefaultCamera(second);
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(scene.defaultCameraNode, second);
    assert.equal(scene.defaultCameraRuntime, second.cameraRuntime);
    assert.equal(scene.undoSceneLabel, 'Undo Set Default Camera');
    await scene.setDefaultCamera(second);
    assert.equal(scene.defaultCameraRevision, 1);
    await stale.setDefaultCamera(stale.root.children[0]);
    assert.match(stale.saveErrors.get('default-camera'), /changed/i);
    assert.equal(stale.defaultCamera, null);
    assert.equal(stale.canUndoScene, false);
    await scene.setDefaultCamera(first);
    await scene.stepSceneHistory('undo');
    assert.equal(scene.defaultCameraNode, second);
    await scene.stepSceneHistory('redo');
    assert.equal(scene.defaultCameraNode, first);
    await scene.setDefaultCamera(null);
    assert.equal(scene.defaultCameraStatus, 'unassigned');
    await scene.stepSceneHistory('undo');
    assert.equal(scene.defaultCameraNode, first);
    const selectedId = first.actualNodeId;
    const reopened = await PropertyScene.fromDescriptor(world);
    assert.equal(reopened.defaultCameraNode.actualNodeId, selectedId);
    assert.equal(await scene.pushTree(first.id, first.sceneId), true);
    assert.deepEqual([...scene.cameraPlacements], [scene.root]);
    assert.equal(scene.defaultCameraNode, undefined);
    assert.equal(scene.canUndoScene, false);
    assert.equal(scene.canRedoScene, false);
    const revision = scene.defaultCameraRevision;
    await scene.setDefaultCamera(null);
    assert.equal(scene.defaultCameraRevision, revision);
    assert.equal(await scene.popTree(), true);
    assert.equal(scene.canUndoScene, true);
    assert.equal(scene.canRedoScene, true);
    assert.equal(scene.defaultCameraNode.actualNodeId, selectedId);
    await scene.deleteNode(scene.defaultCameraNode);
    assert.equal(scene.cameraPlacements.size, 1);
    assert.ok(scene.cameraPlacements.has(scene.root.children[0]));
    assert.equal(scene.defaultCameraStatus, 'unassigned');
    await scene.stepSceneHistory('undo');
    assert.equal(scene.defaultCameraNode.actualNodeId, selectedId);
    assert.equal(scene.cameraPlacements.size, 2);
    assert.ok(scene.cameraPlacements.has(scene.defaultCameraNode));
    await scene.stepSceneHistory('redo');
    assert.equal(scene.defaultCamera, null);
    await sourceScene.setComponentPresence(sourceScene.root, 'Camera', null);
    assert.equal(sourceScene.defaultCameraStatus, 'incompatible');
    await sourceScene.setDefaultCamera(null);
    await sourceScene.stepSceneHistory('undo');
    assert.equal(sourceScene.defaultCameraStatus, 'incompatible');
    await sourceScene.stepSceneHistory('undo');
    assert.equal(sourceScene.defaultCameraStatus, 'resolved');
    const placements = scene.cameraPlacements;
    scene.dispose();
    assert.equal(placements.size, 0);
  } finally {
    await db.end();
  }
});

test('playback owns a temporary camera placement and follows structural history', async t => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const world = await createScene(db, 'Session');
    const scene = await PropertyScene.fromDescriptor(world);
    const source = await createScene(db, 'Rig');
    const foreign = await PropertyScene.fromDescriptor(source);
    await foreign.setComponentPresence(foreign.root, 'Camera', componentDefinitions.cameraProperties.decode());
    await scene.instantiatePrefab(source.id, scene.root);
    await scene.instantiatePrefab(source.id, scene.root);
    const [first, second] = scene.root.children;
    const playback = new playbackModule.default(scene.root, {});
    assert.equal(playback.setActiveCamera(first), false);
    playback.play();
    assert.equal(playback.activeCameraStatus, 'unassigned');
    await scene.setDefaultCamera(first);
    assert.equal(playback.outputCameraRuntime, undefined);
    assert.equal(playback.outputCameraStatus, 'unassigned');
    playback.stop();
    assert.equal(playback.outputCameraStatus, 'resolved');
    assert.equal(playback.outputCameraRuntime, first.cameraRuntime);
    playback.seek(0.5);
    assert.equal(playback.activeCamera, first);
    assert.equal(playback.activeCameraStatus, 'resolved');
    const history = scene.sceneUndo.length;
    const revision = scene.defaultCameraRevision;
    second.transformRuntime.enabled = false;
    assert.equal(playback.setActiveCamera(second), false);
    assert.equal(playback.activeCamera, first);
    second.transformRuntime.enabled = true;
    assert.ok(playback.setActiveCamera(second));
    assert.equal(playback.setActiveCamera(scene.root), false);
    assert.equal(playback.setActiveCamera(foreign.root), false);
    assert.equal(playback.activeCamera, second);
    assert.equal(playback.time, 0.5);
    playback.play();
    playback.pause();
    playback.seek(1);
    const lookup = t.mock.method(references.SceneReferenceIndex.prototype, 'lookup');
    const walk = t.mock.method(references, 'descendants');
    for (let i = 0; i < 100; i++) assert.equal(playback.outputCameraRuntime, second.cameraRuntime);
    assert.equal(lookup.mock.callCount(), 0);
    assert.equal(walk.mock.callCount(), 0);
    assert.equal(scene.sceneUndo.length, history);
    assert.equal(scene.defaultCameraRevision, revision);
    assert.equal(scene.defaultCameraNode, first);
    second.transformRuntime.enabled = false;
    assert.equal(playback.activeCameraStatus, 'inactive');
    second.transformRuntime.enabled = true;
    await scene.deleteNode(second);
    assert.equal(playback.activeCameraStatus, 'missing');
    assert.equal(playback.outputCameraStatus, 'missing');
    assert.equal(playback.outputCameraRuntime, undefined);
    assert.equal(playback.setActiveCamera(second), false);
    await scene.stepSceneHistory('undo');
    assert.equal(playback.activeCamera.actualNodeId, second.actualNodeId);
    assert.notEqual(playback.activeCamera, second);
    assert.equal(playback.activeCameraStatus, 'resolved');
    playback.stop();
    assert.equal(playback.activeCamera, undefined);
    assert.equal(playback.outputCameraRuntime, first.cameraRuntime);
    assert.equal(scene.references.entries.size, 0);
    const other = new playbackModule.default(foreign.root, {});
    other.play();
    assert.ok(other.setActiveCamera(foreign.root));
    const retired = other.outputCameraRuntime;
    await foreign.setComponentPresence(foreign.root, 'Camera', null);
    assert.equal(retired.active, false);
    assert.equal(other.activeCameraStatus, 'incompatible');
    assert.equal(other.outputCameraRuntime, undefined);
    await foreign.stepSceneHistory('undo');
    assert.equal(other.activeCameraStatus, 'resolved');
    assert.equal(other.outputCameraRuntime, foreign.root.cameraRuntime);
    other.stop();
  } finally {
    await db.end();
  }
});

test('combined Transform saves one atomic edit, skips equivalent poses and rejects stale writes', async (t) => {
  const db = await connectTestDatabase(t);
  const main = await createScene(db, 'Combined transform');
  const scene = await PropertyScene.fromDescriptor(main);
  const parent = await scene.addChild(undefined, 'Parent', scene.root);
  const node = await scene.addChild(undefined, 'Child', parent);
  const live = node.transformRuntime;
  const read = async () => (await db.query(
    'select props from components where scene_object_id = $1 and type = $2', [node.sceneObject.id, 'Transform'],
  )).rows[0].props;
  const before = await read();
  const history = scene.sceneUndo.length;
  const patch = t.mock.method(Http.default, 'patch');
  const pose = { translate: [3, 4, 5], rotate: [0, 1, 2], scale: [-1, 2, 3] };
  const input = { ...pose, translate: [...pose.translate] };
  const saving = scene.commitTransform(node, input);
  input.translate[0] = 10;
  assert.equal(await saving, true);
  assert.equal(patch.mock.callCount(), 1);
  assert.match(patch.mock.calls[0].arguments[0], /Transform\/properties$/);
  assert.equal(scene.sceneUndo.length, history + 1);
  assert.deepEqual(await read(), pose);
  assert.deepEqual([...live.position], pose.translate);
  assert.deepEqual([...live.rotation], pose.rotate);
  assert.deepEqual([...live.scale], pose.scale);
  await scene.stepSceneHistory('undo');
  assert.deepEqual(await read(), before);
  assert.deepEqual([...live.position], before.translate);
  assert.deepEqual([...live.rotation], before.rotate);
  assert.equal(await scene.commitTransform(node, { translate: [1e-8, 0, 0], rotate: [0, 0, 2 * Math.PI] }), false);
  assert.equal(await scene.commitTransform(node, { translate: [1, 2, 3], rotate: [0, NaN, 1] }), false);
  assert.equal(patch.mock.callCount(), 2);
  assert.equal(scene.canRedoScene, true);
  await scene.stepSceneHistory('redo');
  assert.deepEqual(await read(), pose);
  const stale = scene.commitTransform(node, before);
  parent.transformRuntime.setPosition(1, 0, 0);
  assert.equal(await stale, false);
  assert.equal(patch.mock.callCount(), 3);
  assert.match(scene.saveErrors.get('transform-command'), /parent changed/);
  const external = { ...pose, rotate: [1, 2, 3] };
  await db.query('update components set props = $1 where scene_object_id = $2 and type = $3',
    [JSON.stringify(external), node.sceneObject.id, 'Transform']);
  assert.equal(await scene.commitTransform(node, before), false);
  assert.equal(patch.mock.callCount(), 4);
  assert.deepEqual(await read(), external);
  assert.deepEqual([...live.position], pose.translate);
  assert.deepEqual([...live.rotation], pose.rotate);
  assert.equal(scene.sceneUndo.length, history + 1);
  assert.equal(scene.sceneHistoryPending, false);
});

test('combined Transform preserves sparse prefab overrides, pending edits, Apply and Revert', async (t) => {
  const { db, scene, local: first, sibling, reopened } = await nestedPersistenceScene(t, false, {
    Transform: { translate: [1, 2, 3] },
  });
  const modifier = first.getTopLevelModifierNode().modifierNode;
  const read = async () => (await db.query(
    'select scene_object from node_modifications where scene_id = $1 and node_id = $2',
    [scene.id, modifier.id],
  )).rows[0]?.scene_object.Transform;
  const pose = { translate: [4, 5, 6], rotate: [0, 1, 0] };
  const scale = [2, 1, 1];
  const update = t.mock.method(scene, 'updateOverride');
  scene.setTransformAxis(first, 'scale', 0, 2);
  assert.equal(await scene.commitTransform(first, pose), true);
  assert.equal(update.mock.callCount(), 2);
  assert.deepEqual(await read(), { ...pose, scale });
  assert.deepEqual([...sibling.transformRuntime.position], [1, 2, 3]);
  assert.deepEqual([...first.transformRuntime.position], pose.translate);
  await scene.stepSceneHistory('undo');
  assert.deepEqual(await read(), { scale });
  assert.deepEqual([...first.transformRuntime.position], [1, 2, 3]);
  assert.equal(first.sceneObject.components.Transform.rotate.override, false);
  await scene.stepSceneHistory('redo');
  assert.deepEqual(await read(), { ...pose, scale });
  assert.equal(first.sceneObject.components.Transform.rotate.override, true);
  await scene.revertOverride(first, modifier, 'Transform', 'rotate');
  assert.deepEqual(await read(), { translate: pose.translate, scale });
  await scene.applyOverride(first, modifier, 'Transform', 'translate');
  assert.deepEqual(await read(), { scale });
  assert.deepEqual([...sibling.transformRuntime.position], pose.translate);
  assert.equal(await scene.commitTransform(first, pose), true);
  assert.deepEqual(await read(), { rotate: pose.rotate, scale });
  const [saved, other] = await reopened();
  assert.deepEqual([...saved.transformRuntime.rotation], pose.rotate);
  assert.deepEqual([...other.transformRuntime.rotation], [0, 0, 0]);
  assert.equal(scene.saveErrors.size, 0);
  // A second editor changed the same override. The stale editor must retain both original channels.
  const history = scene.sceneUndo.length;
  const replacement = { translate: [8, 3, 9], rotate: [1, 0, 0] };
  assert.equal(await saved.scene.commitTransform(saved, replacement), true);
  assert.equal(await scene.commitTransform(first, { translate: [3, 2, 1], rotate: [0, 0, 1] }), false);
  assert.deepEqual(await read(), { ...replacement, scale });
  assert.deepEqual([...first.transformRuntime.position], pose.translate);
  assert.deepEqual([...first.transformRuntime.rotation], pose.rotate);
  assert.equal(scene.sceneUndo.length, history);
  assert.ok(scene.saveErrors.has('transform-command'));
});

test('initial Transform creation rejects malformed poses and captures the shot before history', async t => {
  const db = await connectTestDatabase(t);
  const main = await createScene(db, 'Camera creation');
  const scene = await PropertyScene.fromDescriptor(main);
  assert.equal(scene.supportsInitialTransform, true);
  const url = '/api/scene-objects/' + main.id;
  const transform = { translate: [5, -2, 7], rotate: [0.4, 1, -1.5] };
  const component = { type: 'Camera', props: { fieldOfView: 70, nearClip: 1, farClip: 20 } };
  const payload = { ...ordinaryParent(main.rootNodeId), name: 'Shot', component };
  const counts = async () => (await db.query(`select
    (select count(*) from scene_objects) as objects, (select count(*) from tree_nodes) as nodes,
    (select count(*) from components) as components`)).rows[0];
  const before = await counts();
  for (const invalid of [null, {}, { translate: [0, 0, 0] }, { ...transform, translate: [3, 2] },
    { ...transform, rotate: [1, 2, 3, 4] }, { ...transform, rotate: [0, '1', 2] },
    { ...transform, translate: [0, null, 0] }]) {
    const rejection = await request('POST', url, { ...payload, transform: invalid });
    assert.equal(rejection.status, 422, JSON.stringify(invalid));
  }
  // Failure to capture an undoable attachment must roll back the inserted node and components.
  const orphan = await request('POST', url, { ...payload, parentNodeId: null, transform });
  assert.equal(orphan.status, 409);
  assert.deepEqual(await counts(), before);
  const camera = { type: 'Camera', props: new cameraModule.default(component.props) };
  const post = t.mock.method(Http.default, 'post');
  const patch = t.mock.method(Http.default, 'patch');
  scene.supportsInitialTransform = false;
  assert.equal(await scene.addChild(camera, 'Camera', scene.root, transform), undefined);
  scene.supportsInitialTransform = true;
  const stale = scene.addChild(camera, 'Camera', scene.root, transform);
  scene.root.transformRuntime.setPosition(2, 1, 0);
  assert.equal(await stale, undefined);
  assert.equal(post.mock.callCount(), 0);
  assert.equal(scene.canUndoScene, false);
  const input = { ...transform, translate: [...transform.translate] };
  const pending = scene.addChild(camera, 'Camera', scene.root, input);
  input.translate[0] = 99;
  const child = await pending;
  assert.equal(scene.saveErrors.size, 0);
  assert.equal(post.mock.callCount(), 1);
  assert.equal(patch.mock.callCount(), 0);
  assert.equal(scene.undoSceneLabel, 'Undo Create Camera from View');
  const verify = node => {
    assert.deepEqual([...node.transformRuntime.position], transform.translate);
    assert.deepEqual([...node.transformRuntime.rotation], transform.rotate);
    assert.deepEqual([...node.transformRuntime.scale], [1, 1, 1]);
    assert.equal(node.cameraRuntime.fieldOfView, 70);
  };
  verify(child);
  await scene.stepSceneHistory('undo');
  assert.deepEqual(await counts(), before);
  assert.equal(scene.canUndoScene, false);
  await scene.stepSceneHistory('redo');
  verify(scene.root.children[0]);
  verify((await PropertyScene.fromDescriptor(main)).root.children[0]);
  const ordinary = await scene.addChild({ type: 'Camera', props: new cameraModule.default() }, 'Camera', scene.root);
  assert.deepEqual([...ordinary.transformRuntime.position], [0, 0, 0]);
  assert.deepEqual([...ordinary.transformRuntime.rotation], [0, 0, 0]);
  assert.equal(ordinary.cameraRuntime.fieldOfView, 45);
});

const pilotRender = load('src/Renderer/RenderView.ts', { 'wgpu-matrix': matrix, './Math': {} });
const CameraPilotSession = load('src/Scene/CameraPilotSession.ts', {
  '../Renderer/RenderView': pilotRender,
  '../Renderer/CameraPoseConversion': load('src/Renderer/CameraPoseConversion.ts', {
    'wgpu-matrix': matrix, './CameraRuntime': cameraRuntime,
  }),
  './CameraAuthoring': load('src/Scene/CameraAuthoring.ts', { react: { default: { createContext: () => ({}) } } }),
}).default;

test('camera pilot previews one nested placement and commits only on gesture completion', async t => {
  const { scene, local, sibling, reopened } = await nestedPersistenceScene(t, false, {
    Camera: { fieldOfView: 62 }, Transform: { translate: [1, 2, 3], scale: [2, 2, 2] },
  }, {});
  assert.ok(await scene.commitTransform(local.parent, { scale: [-2, 3, 1], rotate: [0.2, 1, 0] }));
  const history = scene.sceneUndo.length;
  const renderer = { viewMode: 'camera', previewCamera: local.cameraRuntime };
  const pilot = CameraPilotSession.open(local, renderer, () => false);
  const writes = t.mock.method(Http.default, 'put');
  const start = pilot.begin();
  const pose = { cameraToWorld: matrix.mat4.rotationZ(1.2) };
  const view = new pilotRender.RenderView();
  const verify = (node, expected) => {
    node.cameraRuntime.evaluateView(view);
    assert.ok(view.cameraToWorld.every((v, i) => Math.abs(v - expected[i]) < 1e-5));
    assert.equal(node.cameraRuntime.fieldOfView, 62);
    assert.deepEqual([...node.transformRuntime.scale], [2, 2, 2]);
  };
  for (let i = 1; i <= 60; i++) {
    pose.cameraToWorld[12] = i / 10;
    assert.equal(pilot.preview(pose), true);
    verify(local, pose.cameraToWorld);
  }
  assert.equal(writes.mock.callCount(), 0);
  assert.equal(scene.sceneUndo.length, history);
  assert.deepEqual([...local.transformRuntime.position], [1, 2, 3]);
  assert.equal(local.sceneObject.components.Transform.translate.override, false);
  assert.equal(local.positionPreview, undefined);
  assert.equal(pilot.preview(start), true);
  assert.equal(await pilot.commit(), false);
  assert.equal(writes.mock.callCount(), 0);
  assert.ok(pilot.begin());
  assert.ok(pilot.preview(pose));
  const save = pilot.commit();
  assert.equal(pilot.pending, true);
  assert.equal(pilot.begin(), undefined);
  verify(local, pose.cameraToWorld);
  assert.equal(await save, true);
  assert.equal(writes.mock.callCount(), 1);
  assert.equal(scene.sceneUndo.length, history + 1);
  assert.equal(scene.undoSceneLabel, 'Undo Pilot Camera');
  assert.equal(local.sceneObject.components.Transform.translate.override, true);
  assert.equal(local.sceneObject.components.Transform.rotate.override, true);
  assert.equal(local.sceneObject.components.Transform.scale.override, false);
  assert.deepEqual([...sibling.transformRuntime.position], [1, 2, 3]);
  const [saved] = await reopened();
  verify(saved, pose.cameraToWorld);
  assert.ok(pilot.begin());
  assert.ok(pilot.preview({ cameraToWorld: matrix.mat4.identity() }));
  scene.cancelViewportDrag();
  assert.equal(pilot.active, false);
  assert.equal(scene.cancelViewportDrag, undefined);
  verify(local, pose.cameraToWorld);
  assert.equal(writes.mock.callCount(), 1);
  await scene.stepSceneHistory('undo');
  assert.deepEqual([...local.transformRuntime.position], [1, 2, 3]);
  assert.equal(local.sceneObject.components.Transform.rotate.override, false);
  const cancelled = CameraPilotSession.open(local, renderer, () => false);
  assert.ok(cancelled.begin());
  assert.ok(cancelled.preview(pose));
  cancelled.cancel();
  assert.equal(scene.canRedoScene, true);
  await scene.stepSceneHistory('redo');
  verify(local, pose.cameraToWorld);
  assert.equal(scene.saveErrors.size, 0);
});

test('camera pilot releases only its preview on conflict, cancellation and rejection', async t => {
  const { scene } = await nestedPersistenceScene(t);
  const node = await scene.addChild({ type: 'Camera', props: new cameraModule.default() }, 'Camera', scene.root);
  const renderer = { viewMode: 'scene', previewCamera: node.cameraRuntime, playback: { active: false } };
  let recording = false;
  const open = () => CameraPilotSession.open(node, renderer, () => recording);
  assert.equal(open(), undefined);
  renderer.viewMode = 'camera';
  renderer.playback.active = true;
  assert.equal(open(), undefined);
  renderer.playback.active = false;
  recording = true;
  assert.equal(open(), undefined);
  recording = false;
  const history = scene.sceneUndo.length;
  const pose = { cameraToWorld: matrix.mat4.translation([3, 2, 1]) };
  function moving() {
    const pilot = open();
    assert.ok(pilot.begin());
    assert.ok(pilot.preview(pose));
    assert.equal(node.renderNode.transform[12], 3);
    return pilot;
  }
  const switched = moving();
  renderer.viewMode = 'output';
  assert.equal(await switched.commit(), false);
  assert.equal(node.renderNode.transform[12], 0);
  renderer.viewMode = 'camera';
  const paused = moving();
  renderer.playback.active = true;
  assert.equal(paused.preview(pose), false);
  assert.equal(node.renderNode.transform[12], 0);
  renderer.playback.active = false;
  const interrupted = moving();
  const animation = { position: [10, 0, 0], rotation: [1, 2, 3] };
  node.setPositionPreview(animation);
  assert.equal(await interrupted.commit(), false);
  assert.equal(node.positionPreview, animation);
  assert.equal(node.renderNode.transform[12], 10);
  assert.equal(open(), undefined);
  node.setPositionPreview();
  const scaled = moving();
  node.transformRuntime.setScale(2, 3, 4);
  assert.equal(await scaled.commit(), false);
  assert.equal(scaled.active, false);
  const stale = moving();
  node.transformRuntime.setPosition(7, 0, 0);
  assert.equal(await stale.commit(), false);
  assert.equal(node.renderNode.transform[12], 7);
  assert.deepEqual([...node.renderNode.scale], [2, 3, 4]);
  node.resetRuntime();
  const changed = moving();
  scene.root.transformRuntime.setScale(0, 1, 1);
  assert.equal(changed.preview(pose), false);
  assert.equal(open(), undefined);
  scene.root.transformRuntime.setScale(1, 1, 1);
  const invalid = moving();
  const bad = matrix.mat4.identity();
  bad[0] = NaN;
  assert.throws(() => invalid.preview({ cameraToWorld: bad }), RangeError);
  assert.equal(node.renderNode.transform[12], 0);
  const rejected = moving();
  const failure = delayFailure(scene, 'persistComponentProperties');
  const saving = rejected.commit();
  await failure.ready;
  assert.equal(node.renderNode.transform[12], 3);
  failure.reject();
  assert.equal(await saving, false);
  assert.equal(rejected.active, false);
  assert.equal(scene.cancelCameraPilot, undefined);
  assert.equal(node.renderNode.transform[12], 0);
  assert.equal(scene.sceneUndo.length, history);
  assert.equal(scene.cancelViewportDrag, undefined);
  assert.ok(scene.saveErrors.has('transform-command'));
  const submitted = moving();
  const save = submitted.commit();
  submitted.cancel();
  assert.equal(await save, true);
  assert.equal(scene.sceneUndo.length, history + 1);
  assert.equal(scene.cancelCameraPilot, undefined);
  assert.deepEqual([...node.transformRuntime.position], [3, 2, 1]);
  assert.equal(scene.saveErrors.size, 0);
});

test('piloting survives unrelated drafts and cancels before dependent transforms and tree navigation', async t => {
  const { scene, local, sibling, reopened } = await nestedPersistenceScene(t, false, {
    Camera: {}, Transform: { translate: [1, 2, 3] },
  }, {});
  const renderer = { viewMode: 'camera', previewCamera: local.cameraRuntime };
  const open = () => CameraPilotSession.open(local, renderer, () => false);
  const pilot = open();
  scene.setTransformPosition(sibling, [4, 5, 6]);
  assert.ok(pilot.active && pilot.begin());
  assert.ok(pilot.preview({ cameraToWorld: matrix.mat4.translation([8, 9, 10]) }));
  scene.finishTransformPosition(sibling);
  await scene.pendingSaves;
  assert.equal(pilot.active, true);
  scene.setTransformPosition(local, [2, 3, 4]);
  assert.equal(pilot.active, false);
  assert.equal(scene.cancelViewportDrag, undefined);
  assert.deepEqual([...local.renderNode.translate], [2, 3, 4]);
  await scene.pendingSaves;
  assert.equal(await pilot.commit(), false);
  const idle = open();
  scene.setTransformPosition(local.parent, [1, 0, 0]);
  assert.equal(idle.active, false);
  await scene.pendingSaves;
  const [saved, other] = await reopened();
  assert.deepEqual([...saved.transformRuntime.position], [2, 3, 4]);
  assert.deepEqual([...other.transformRuntime.position], [4, 5, 6]);
  const undo = open();
  await scene.stepSceneHistory('undo');
  assert.equal(undo.active, false);
  const redo = open();
  assert.ok(redo.begin());
  assert.ok(redo.preview({ cameraToWorld: matrix.mat4.identity() }));
  await scene.stepSceneHistory('redo');
  assert.equal(redo.active, false);
  assert.equal(scene.cancelViewportDrag, undefined);
  const isolation = open();
  assert.ok(isolation.begin());
  assert.ok(isolation.preview({ cameraToWorld: matrix.mat4.identity() }));
  const switchTree = scene.pushTree(local.id, local.sceneId);
  assert.equal(isolation.active, false);
  assert.equal(scene.cancelCameraPilot, undefined);
  assert.ok(await switchTree, scene.treeError);
});

test('reparenting and deleting cameras release unfinished poses before structural edits', async t => {
  const { scene } = await nestedPersistenceScene(t);
  const parent = await scene.addChild(undefined, 'Mount', scene.root);
  const camera = await scene.addChild({ type: 'Camera', props: new cameraModule.default() }, 'Shot', scene.root);
  const renderer = { viewMode: 'camera', previewCamera: camera.cameraRuntime };
  for (const edit of [() => scene.moveNode(camera, parent), () => scene.deleteNode(camera)]) {
    const count = scene.sceneUndo.length;
    const pilot = CameraPilotSession.open(camera, renderer, () => false);
    assert.ok(pilot.begin());
    assert.ok(pilot.preview({ cameraToWorld: matrix.mat4.translation([3, 1, 2]) }));
    const editing = edit();
    assert.equal(pilot.active, false);
    assert.deepEqual([...camera.renderNode.translate], [0, 0, 0]);
    await editing;
    assert.equal(scene.sceneUndo.length, count + 1);
    assert.equal(scene.cancelCameraPilot, undefined);
    assert.equal(await pilot.commit(), false);
  }
});

// Exercise the saved room graphs in the disposable history database. Only the
// shader fetch is adapted to the test transport. No GPU or user assets needed.
function roomMaterialManager() {
  const shaderManager = {
    shaders: new Map(),
    getShader: id => expectSuccess(request('GET', '/api/shader-descriptors/' + id)),
  };
  const item = load('src/Renderer/Materials/MaterialItem.ts', {
    '../../Animation/Material': materialFields,
    '../../State/Entity': load('src/State/Entity.ts'),
    '../ShaderBuilder/Value': load('src/Renderer/ShaderBuilder/Value.ts'),
    '../shaders/ShaderManager': { shaderManager },
  });
  return load('src/Renderer/Materials/MaterialManager.ts', {
    '../../Http/src': Http,
    './MaterialItem': item,
    '../shaders/descriptors/StandardPbr': load('src/Renderer/shaders/descriptors/StandardPbr.ts'),
    '../../State/SaveQueue': load('src/State/SaveQueue.ts'),
    '../../Animation/Material': materialFields,
    '../shaders/ShaderManager': { shaderManager },
  }).materialManager;
}

for (const [slot, finish] of [['Mesh', 'wood'], ['Cube', 'wood'], ['Mesh', 'surfaces'], ['Cube', 'surfaces']]) {
  test(`Music Room ${slot} ${finish} persist, inherit and animate independently`, async t => {
    const { woodGraph } = await import('../performance/room-wood.mjs');
    const { surfaceGraph } = await import('../performance/room-surfaces.mjs');
    const db = await connectTestDatabase(t);
    const project = await expectSuccess(request('POST', '/api/projects'));
    const parent = '?parentId=' + project.rootFolder;
    const { rows: [texture] } = await db.query(
      'insert into textures(name, filename) values ($1, $2) returning id', ['Grain', 'grain.png']);
    const wood = finish === 'wood';
    const descriptor = (wood ? woodGraph : surfaceGraph)(texture.id);
    const { itemId: shaderId } = await expectSuccess(request('POST', '/api/shader-descriptors' + parent,
      { name: wood ? 'Finished wood' : 'Interior finishes', descriptor }));
    const fields = descriptor.properties.filter(p => p.dataType === 'float');
    const properties = descriptor.properties.map(({ name, propertyId, dataType, value }) => ({
      name, propertyId, builtin: false, value: { dataType, value },
    }));
    const create = async name => (await expectSuccess(request('POST', '/api/materials' + parent,
      { name, shaderId, properties }))).itemId;
    const original = await create('Inherited');
    const alternate = await create('Alternate');
    const editor = roomMaterialManager();
    const edited = await editor.getItem(alternate);
    const values = wood ? { Gain: 5, BaseRoughness: 0.46, ClearCoat: 0.86, CoatRoughness: 0.19 }
      : { Gain: 3.5, Metallic: 0.76, Roughness: 0.43 };
    mobx.runInAction(() => {
      for (const p of edited.properties) {
        if (p.name in values) p.value.value = values[p.name];
      }
    });
    await editor.applyPropertyValues(edited);
    assert.equal(editor.saves.errors.size, 0);
    const manager = roomMaterialManager();
    const saved = await manager.getItem(alternate);
    assert.deepEqual(saved.shaderDescriptor, descriptor);
    const read = item => Object.fromEntries(item.properties.map(p => [p.name, p.value.value]));
    const savedValues = { [properties[0].name]: texture.id, ...values };
    assert.deepEqual(read(saved), savedValues);
    const inheritedValues = Object.fromEntries(properties.map(p => [p.name, p.value.value]));
    assert.deepEqual(read(await manager.getItem(original)), inheritedValues);
    for (const key of ['resolveParameters', 'animatedValues']) {
      t.mock.method(sceneMaterials, key, manager[key].bind(manager));
    }

    const tracks = fields.map((field, i) => ({
      id: field.name, kind: 'property',
      target: { nodeId: null, instancePath: [], component: slot,
        property: materialFields.materialKey(slot, shaderId, field) },
      channels: { x: [
        { id: 'start-' + i, time: 0, value: 0, interpolation: 'linear' },
        { id: 'end-' + i, time: 2, value: (i + 1) / 4, interpolation: 'linear' },
      ] },
    }));
    const animation = { schemaVersion: 1, frameRate: 30, duration: 2, loop: false, tracks };
    const { clip } = await expectSuccess(request('POST', '/api/animation-clips', {
      projectId: project.id, parentId: project.rootFolder, name: 'Finish sweep', descriptor: animation,
    }));
    const persisted = await expectSuccess(request('GET', '/api/animation-clips/' + clip.id));
    assert.deepEqual(persisted.descriptor, animation);
    const leaf = await createScene(db, 'Panel');
    const world = await createScene(db, 'Room');
    for (const [asset, type] of [[leaf, 'tree-node'], [world, 'scene']]) {
      await db.query('insert into folder_items(name,type,item_id,parent_id) values ($1,$2,$3,$4)',
        [asset.name, type, asset.id, project.rootFolder]);
    }
    const components = { [slot]: { materialId: original }, AnimationPlayer: { autoplay: clip.id, speed: 1 } };
    for (const [type, props] of Object.entries(components)) {
      await expectSuccess(request('POST', '/api/scene-objects/' + leaf.objectId + '/components', { type, props }));
    }
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(leaf.id, scene.root);
    await scene.instantiatePrefab(leaf.id, scene.root);
    const [a, b] = scene.root.children;
    const runtime = node => slot === 'Mesh' ? node.meshRuntime : node.cubeRuntime;
    const verify = async (first, second, override) => {
      await scene.pendingSaves;
      assert.equal(scene.saveErrors.size, 0);
      const reopened = await PropertyScene.fromDescriptor(world);
      for (const node of [a, b]) {
        const copy = reopened.root.children.find(n => n.actualNodeId === node.actualNodeId);
        for (const placement of [node, copy]) {
          assert.equal(runtime(placement).materialId, node === a ? first : second);
          assert.equal(placement.sceneObject.components[slot].materialId.override, node === a && override);
        }
      }
    };
    const menu = async label => {
      scene.getApplyTargets(a, slot, 'materialId').find(item => item.label === label).action();
      await scene.pendingSaves;
      await delay(0);
    };
    if (slot === 'Mesh') {
      const field = inspectorModules()['./Fields/ComponentFields'].meshFields.materialId;
      scene.setComponentProperty(a, field.target(a.sceneObject.components.Mesh, a), alternate);
    } else cubeControls(a).material(String(alternate));
    await verify(alternate, original, true);
    await menu('Revert Override');
    await verify(original, original, false);
    await scene.stepSceneHistory('undo');
    await verify(alternate, original, true);
    await menu('Apply to Panel');
    await verify(alternate, alternate, false);
    await scene.stepSceneHistory('undo');
    await verify(alternate, original, true);
    await scene.stepSceneHistory('redo');
    await verify(alternate, alternate, false);

    // Leave a real redo entry in place so accidental history clearing is observable.
    await scene.stepSceneHistory('undo');
    await verify(alternate, original, true);
    assert.ok(scene.sceneRedo.length);
    const history = () => JSON.stringify([scene.sceneUndo, scene.sceneRedo]);
    const before = history();
    const saves = [scene.saves, manager.saves].map(queue => t.mock.method(queue, 'enqueue'));
    const playback = new playbackModule.default(scene.root,
      { find: id => id === clip.id ? { clip: persisted.descriptor } : undefined });
    const local = runtime(a).material, sibling = runtime(b).material;
    assert.equal(local.parameter(properties[0].name), undefined);
    for (const field of fields) {
      const handle = local.parameter(field.propertyId);
      assert.equal(handle.value, values[field.name]);
      handle.value = 0.875;
      assert.equal(handle.value, 0.875);
      assert.equal(sibling.parameter(field.name).value, inheritedValues[field.name]);
    }
    for (const time of [0, 1, 1.5]) {
      playback.seek(time);
      assert.equal(playback.warning, '');
      for (const [i, track] of tracks.entries()) {
        for (const material of [local, sibling]) {
          assert.equal(material.pose[track.target.property][0], time * (i + 1) / 8);
        }
      }
    }
    playback.stop();
    for (const material of [local, sibling]) {
      assert.equal(material.pose, undefined);
      const expected = material === local ? values : inheritedValues;
      for (const field of fields) assert.equal(material.parameter(field.name).value, expected[field.name]);
    }
    await Promise.all([scene.pendingSaves, manager.saves.pending]);
    for (const save of saves) assert.equal(save.mock.callCount(), 0);
    assert.equal(history(), before);
    await verify(alternate, original, true);
    await scene.stepSceneHistory('redo');
    await verify(alternate, alternate, false);
    assert.deepEqual(read(await roomMaterialManager().getItem(alternate)), savedValues);
  });
}

test('scene loading prefers the tree environment and serializes an independent authored snapshot', async () => {
  const { rootFolder } = await expectSuccess(request('POST', '/api/projects'));
  const item = await expectSuccess(request('POST', '/api/scenes?parentId=' + rootFolder, { name: 'Environment' }));
  const path = '/api/scenes/' + item.itemId;
  const stale = await expectSuccess(request('GET', path));
  const environment = { ...stale.environment, intensity: 0, rotation: -Math.PI / 3,
    backgroundMode: 'Environment', backgroundIntensity: 0.625 };
  await expectSuccess(request('PATCH', path + '/environment', { expectedRevision: 0, environment }));
  const scene = await PropertyScene.fromDescriptor(stale);
  try {
    assert.equal(scene.environmentRevision, 1);
    assert.deepEqual({ ...scene.environment }, environment);
    assert.equal(scene.defaultCameraRevision, 0);
    const descriptor = scene.toDescriptor();
    assert.equal(descriptor.environmentRevision, 1);
    assert.deepEqual({ ...descriptor.environment }, environment);
    descriptor.environment.rotation = 0;
    assert.equal(scene.environment.rotation, environment.rotation);
    assert.equal((await expectSuccess(request('GET', path))).environmentRevision, 1);
  } finally {
    scene.dispose();
  }
});

test('queued environment fields isolate rejected saves and protect undo while editing a prefab', async t => {
  const { rootFolder } = await expectSuccess(request('POST', '/api/projects'));
  const item = await expectSuccess(request('POST', '/api/scenes?parentId=' + rootFolder, { name: 'Studio' }));
  const path = '/api/scenes/' + item.itemId;
  const scene = await PropertyScene.fromDescriptor(await expectSuccess(request('GET', path)));
  const writes = t.mock.method(Http.default, 'patch');
  try {
    scene.previewEnvironment('intensity', 2);
    assert.equal(scene.canUndoScene, false, 'Inactive scene accepted input');
    store.scene = scene;
    scene.previewEnvironment('intensity', 2);
    scene.previewEnvironment('intensity', 1);
    assert.equal(scene.canUndoScene, false, 'Reverted draft still available');
    scene.setEnvironmentAsset(2147483647);
    scene.previewEnvironment('intensity', 2);
    scene.finishEnvironmentEdit('intensity');
    scene.previewEnvironment('rotation', Math.PI);
    assert.equal(scene.environmentPreview.assetId, 2147483647);
    assert.equal(scene.environmentPreview.intensity, 2);
    await scene.pendingSaves;
    assert.equal(scene.environment.assetId, null);
    assert.equal(scene.environment.intensity, 2);
    assert.equal(scene.environment.rotation, Math.PI);
    assert.equal(scene.environmentRevision, 2);
    assert.equal(scene.saveErrors.has('environment:assetId'), true);
    assert.deepEqual(writes.mock.calls.map(call => call.arguments[1].expectedRevision), [0, 0, 1]);
    mobx.runInAction(() => scene.rootStack.push({ sceneId: -1, id: -1 }));
    assert.equal(scene.canUndoScene, false);
    scene.previewEnvironment('intensity', 3);
    await scene.stepSceneHistory('undo');
    mobx.runInAction(() => scene.rootStack.pop());
    assert.equal(scene.environmentPreview.intensity, 2);
    assert.equal(scene.environmentRevision, 2);
    await scene.stepSceneHistory('undo');
    assert.equal(scene.environment.rotation, 0);
    assert.equal(scene.environment.intensity, 2);
    assert.equal(scene.environmentRevision, 3);
    await expectSuccess(request('PATCH', path + '/environment', {
      environment: { ...scene.environment, intensity: 8 }, expectedRevision: 3,
    }));
    await scene.stepSceneHistory('redo');
    assert.equal(scene.saveErrors.has('scene-history'), true);
    assert.equal(scene.canRedoScene, true);
    assert.equal(scene.environment.rotation, 0);
    assert.equal((await expectSuccess(request('GET', path))).environment.intensity, 8);
  } finally {
    store.scene = undefined;
    scene.dispose();
  }
});

test('reflection probe presence, settings and selection share history without changing the camera', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const world = await createScene(db, 'Reflection study');
    const scene = await PropertyScene.fromDescriptor(world);
    const defaults = componentDefinitions.probeProperties.decode();
    const node = scene.root;
    assert.equal(scene.activeProbeStatus, 'unassigned');
    await scene.setComponentPresence(node, 'Camera', componentDefinitions.cameraProperties.decode());
    await scene.setDefaultCamera(node);
    await scene.setComponentPresence(node, 'ReflectionProbe', defaults);
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(scene.activeProbeNode, node);
    assert.equal(scene.activeProbeStatus, 'resolved');
    assert.equal(scene.activeProbeRevision, 1);
    assert.equal(references.referenceKey(scene.activeProbe), '[[],null]');
    await scene.stepSceneHistory('undo');
    assert.equal(scene.activeProbe, null);
    assert.equal(node.sceneObject.components.ReflectionProbe, undefined);
    await scene.stepSceneHistory('redo');
    assert.equal(scene.activeProbeNode, node);
    const props = node.sceneObject.components.ReflectionProbe;
    for (const [key, value] of Object.entries({ sizeX: 9, sizeY: 4, sizeZ: 8, intensity: 0, fadeDistance: 0, enabled: false })) {
      scene.setComponentProperty(node, editing.probeTarget(props, key), value);
      await scene.pendingSaves;
      assert.deepEqual([...scene.saveErrors], []);
      assert.equal(props[key].get(), value);
    }
    const saved = await PropertyScene.fromDescriptor(world);
    assert.equal(saved.activeProbeNode, saved.root);
    assert.equal(saved.activeProbeStatus, 'inactive');
    assert.equal(saved.defaultCameraNode, saved.root);
    assert.equal(saved.defaultCameraRevision, 1);
    assert.deepEqual(saved.root.sceneObject.components.ReflectionProbe.toDescriptor(false), props.toDescriptor(false));
    const url = '/api/scene-objects/' + world.objectId + '/components/ReflectionProbe';
    for (const patch of [{ sizeX: 0 }, { enabled: 1 }, { fadeDistance: -1 }, { intensity: -1 }, { other: 0 }]) {
      assert.equal((await request('PATCH', url, { ...defaults, ...patch })).status, 422);
    }
    await scene.setComponentPresence(node, 'ReflectionProbe', null);
    assert.equal(scene.activeProbe, null);
    await scene.stepSceneHistory('undo');
    assert.equal(scene.activeProbeNode, node);
    assert.equal(node.sceneObject.components.ReflectionProbe.sizeX.get(), 9);
    await scene.setActiveProbe(null);
    await saved.setActiveProbe(null);
    assert.match(saved.saveErrors.get('active-probe'), /changed/i);
    await scene.stepSceneHistory('undo');
    assert.equal(scene.activeProbeNode, node);
    await scene.stepSceneHistory('redo');
    assert.equal(scene.activeProbe, null);
    assert.equal(scene.defaultCameraNode, node);
  } finally {
    await db.end();
  }
});

test('reflection probe and camera references track separate nested placements through deletion and undo', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const source = await createScene(db, 'Probe source');
    const base = await PropertyScene.fromDescriptor(source);
    await base.setComponentPresence(base.root, 'ReflectionProbe', componentDefinitions.probeProperties.decode());
    await base.setComponentPresence(base.root, 'Camera', componentDefinitions.cameraProperties.decode());
    const outer = await createScene(db, 'Probe rig');
    const rig = await PropertyScene.fromDescriptor(outer);
    await rig.instantiatePrefab(source.id, rig.root);
    const world = await createScene(db, 'Probe placements');
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(outer.id, scene.root);
    await scene.instantiatePrefab(outer.id, scene.root);
    const [first, second] = scene.root.children.map(n => n.children[0]);
    await scene.setDefaultCamera(first);
    await scene.setActiveProbe(second);
    assert.deepEqual([...scene.saveErrors], []);
    const props = second.sceneObject.components.ReflectionProbe;
    scene.setComponentProperty(second, editing.probeTarget(props, 'sizeZ'), 10);
    await scene.pendingSaves;
    assert.deepEqual([...scene.saveErrors], []);
    assert.deepEqual(structuredClone(props.toDescriptor(true)), { sizeZ: 10 });
    assert.equal(first.sceneObject.components.ReflectionProbe.sizeZ.get(), 5);
    const saved = await PropertyScene.fromDescriptor(world);
    assert.equal(saved.activeProbeNode.parent.actualNodeId, second.parent.actualNodeId);
    assert.equal(saved.activeProbeNode.sceneObject.components.ReflectionProbe.sizeZ.get(), 10);
    assert.equal(saved.defaultCameraNode.parent.actualNodeId, first.parent.actualNodeId);
    await scene.setActiveProbe(first);
    await scene.deleteNode(first.parent);
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(scene.activeProbe, null);
    assert.equal(scene.defaultCamera, null);
    await scene.stepSceneHistory('undo');
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(scene.defaultCameraStatus, 'resolved');
    assert.equal(scene.activeProbeNode, scene.defaultCameraNode);
    await scene.stepSceneHistory('redo');
    assert.equal(scene.activeProbe, null);
    assert.equal(scene.defaultCamera, null);
  } finally {
    await db.end();
  }
});

test('auto-selection uses the full prefab attachment path and follows reparenting', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const source = await createScene(db, 'Probe mount');
    const world = await createScene(db, 'Attached probe');
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(source.id, scene.root);
    const mount = scene.root.children[0];
    const child = await scene.addChild(undefined, 'Attached', mount);
    const defaults = componentDefinitions.probeProperties.decode();
    await scene.setComponentPresence(child, 'ReflectionProbe', defaults);
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(scene.activeProbeNode, child);
    assert.equal(references.referenceKey(scene.activeProbe), references.referenceKey(references.referenceFor(scene.root, child)));
    await scene.moveNode(child, scene.root);
    assert.equal(scene.activeProbeNode, child);
    assert.equal(scene.activeProbe.instancePath.length, 0);
    await scene.stepSceneHistory('undo');
    assert.equal(scene.activeProbeNode.parent, mount);
    await scene.setComponentPresence(scene.root, 'ReflectionProbe', defaults);
    assert.equal(scene.activeProbeNode, child);
    const url = '/api/scenes/' + world.id + '/active-probe';
    const invalid = await request('PATCH', url, {
      address: references.referenceFor(scene.root, mount), expectedRevision: scene.activeProbeRevision,
    });
    assert.equal(invalid.status, 422);
    await scene.setComponentPresence(child, 'ReflectionProbe', null);
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(scene.activeProbeStatus, 'unassigned');
    assert.ok(scene.root.sceneObject.components.ReflectionProbe);
  } finally {
    await db.end();
  }
});

test('lighting presets validate native units, retain placements and undo atomically', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const world = await createScene(db, 'Preset scene');
    const source = await createScene(db, 'Lamp prefab');
    const base = await PropertyScene.fromDescriptor(source);
    const lamp = await base.addChild({
      type: 'Light', props: { toDescriptor: () => ({ lightType: 'point', lightingMode: 'Physical' }) },
    }, 'Lamp', base.root);
    const scene = await PropertyScene.fromDescriptor(world);
    assert.equal(scene.lightingPresets.length, 0);
    await scene.instantiatePrefab(source.id, scene.root);
    await scene.instantiatePrefab(source.id, scene.root);
    const [first, second] = scene.root.children.map(n => n.children[0]);
    const entry = (node, id) => ({
      id, target: references.referenceFor(scene.root, node), enabled: true, color: [1, 1, 1, 1],
      lightingMode: 'Physical', lightType: 'point', luminousFlux: 1800, useTemperature: true, temperatureK: 3000,
    });
    const a = entry(first, 'first');
    const b = entry(second, 'second');
    const evening = { version: 1, id: 'a', name: 'Evening', lights: [a, b] };
    const morning = { version: 1, id: 'b', name: 'Morning', lights: [{ ...b, enabled: false }] };
    const list = [evening, morning];
    const url = '/api/scenes/' + world.id + '/lighting-presets';
    const save = (lightingPresets, expectedRevision = 0) => request('PATCH', url, { expectedRevision, lightingPresets });
    for (const bad of [
      [evening, { ...morning, name: 'evening' }], [evening, { ...morning, id: 'a' }],
      [{ ...evening, version: 2 }], [{ ...evening, lights: [a, { ...a, id: 'other' }] }],
      ...[{ luminousFlux: -1 }, { temperatureK: 40001 }, { color: [1, 1] }, { illuminance: 3 },
        { lightType: 'directional' }, { enabled: 0 }, { target: { instancePath: ['1'], nodeId: 1 } },
      ].map(change => [{ ...evening, lights: [{ ...a, ...change }] }]),
    ]) {
      assert.throws(() => presets.validateLightingPresets(bad));
      assert.equal((await save(bad)).status, 422);
    }
    for (const change of [{ target: null }, { target: { instancePath: [], nodeId: null } },
      { target: { instancePath: [], nodeId: lamp.id } }, { lightType: 'spot' }]) {
      assert.equal((await save([{ ...evening, lights: [{ ...a, ...change }] }])).status, 422);
    }
    await scene.setLightingPresets(list);
    const ok = () => assert.deepEqual([...scene.saveErrors], []);
    ok();
    assert.equal(scene.lightingPresetsRevision, 1);
    assert.equal((await save([])).status, 409);
    await scene.stepSceneHistory('undo');
    ok();
    assert.equal(scene.lightingPresets.length, 0);
    await scene.stepSceneHistory('redo');
    ok();
    const reopened = await PropertyScene.fromDescriptor(world);
    assert.deepEqual(structuredClone(reopened.toDescriptor().lightingPresets), structuredClone(list));
    assert.equal(reopened.lightingPresetsRevision, 3);
    const copy = await createScene(db, 'Lighting copy');
    const duplicate = await PropertyScene.fromDescriptor(copy);
    await duplicate.instantiatePrefab(source.id, duplicate.root);
    await duplicate.instantiatePrefab(source.id, duplicate.root);
    const mapping = new Map([a, b].map((light, i) => [references.referenceKey(light.target),
      references.referenceFor(duplicate.root, duplicate.root.children[i].children[0])]));
    assert.throws(() => targets.copyLightingPresets(list, new Map()), /Missing copied/);
    const copied = targets.copyLightingPresets(list, mapping);
    assert.equal(copied.lightingPresetsRevision, 0);
    assert.notEqual(copied.lightingPresets[0].lights[0].color, a.color);
    await duplicate.setLightingPresets(copied.lightingPresets);
    assert.deepEqual([...duplicate.saveErrors], []);
    const restoredCopy = await PropertyScene.fromDescriptor(copy);
    const matches = targets.presetTargets(restoredCopy.root, restoredCopy.lightingPresets[0].lights);
    assert.equal(matches[0].node.parent.actualNodeId, duplicate.root.children[0].actualNodeId);
    assert.equal(matches[1].node.parent.actualNodeId, duplicate.root.children[1].actualNodeId);
    await scene.deleteNode(second.parent);
    ok();
    assert.equal(scene.lightingPresetsRevision, 4);
    assert.equal(scene.lightingPresets[0].lights[1].target, null);
    assert.equal(scene.lightingPresets[1].lights[0].target, null);
    assert.equal(targets.presetTargets(scene.root, scene.lightingPresets[0].lights)[0].node, first);
    await scene.stepSceneHistory('undo');
    ok();
    assert.deepEqual(structuredClone(scene.lightingPresets), structuredClone(list));
    const { rows: [{ id }] } = await db.query(
      "insert into folder_items(name, type) values ('Preset conversion', 'folder') returning id");
    await base.createPrefab(lamp, { id, items: [], addItem(item) { this.items.push(item); } });
    assert.deepEqual([...base.saveErrors], []);
    await reopened.refreshCachedSelections();
    const converted = reopened.lightingPresets[0].lights;
    assert.equal(converted[0].target.instancePath.length, 2);
    assert.ok(targets.presetTargets(reopened.root, converted).every(match => match.status === 'resolved'));
    assert.equal(reopened.lightingPresetsRevision, 6);
    await base.stepSceneHistory('undo');
    await reopened.refreshCachedSelections();
    assert.deepEqual(structuredClone(reopened.lightingPresets), structuredClone(list));
    await scene.setLightingPresets([]);
    assert.match(scene.saveErrors.get('lighting-presets'), /changed/i);
  } finally {
    await db.end();
  }
});

test('preset validation respects prefab light overrides, native units and attachment moves', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const source = await createScene(db, 'Light mount');
    const base = await PropertyScene.fromDescriptor(source);
    await base.setComponentPresence(base.root, 'Light', componentDefinitions.lightProperties.decode());
    const world = await createScene(db, 'Light rig');
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(source.id, scene.root);
    const mount = scene.root.children[0];
    const props = mount.sceneObject.components.Light;
    scene.setComponentProperty(mount, editing.lightTarget(props, 'lightType'), 'directional');
    await scene.pendingSaves;
    scene.setComponentProperty(mount, editing.lightTarget(props, 'lightingMode'), 'Physical');
    await scene.pendingSaves;
    const child = await scene.addChild({ type: 'Light', props: { toDescriptor: () => ({}) } }, 'Fill', mount);
    const common = { enabled: true, color: [1, 1, 1, 1], useTemperature: false, temperatureK: 6500 };
    const key = { ...common, id: 'key', target: references.referenceFor(scene.root, mount),
      lightType: 'directional', lightingMode: 'Physical', illuminance: 100 };
    const fill = { ...common, id: 'fill', target: references.referenceFor(scene.root, child),
      lightType: 'point', lightingMode: 'Legacy', intensity: 0.5 };
    const preset = { version: 1, id: 'one', name: 'One', lights: [key, fill] };
    await scene.setLightingPresets([preset]);
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(scene.lightingPresetsRevision, 1);
    await scene.moveNode(child, scene.root);
    assert.equal(scene.lightingPresets[0].lights[1].target.instancePath.length, 0);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(structuredClone(scene.lightingPresets), structuredClone([preset]));
    await scene.setComponentPresence(child, 'Light', null);
    assert.equal(targets.presetTargets(scene.root, scene.lightingPresets[0].lights)[1].status, 'incompatible');
    await scene.setLightingPresets([]);
    await scene.stepSceneHistory('undo');
    assert.deepEqual(structuredClone(scene.lightingPresets), structuredClone([preset]));
    await scene.stepSceneHistory('undo');
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(targets.presetTargets(scene.root, scene.lightingPresets[0].lights)[1].status, 'resolved');
  } finally {
    await db.end();
  }
});

test('lighting preview switches against the live baseline, isolates instances and never records a take', async t => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const source = await createScene(db, 'Fixture');
    const base = await PropertyScene.fromDescriptor(source);
    await base.setComponentPresence(base.root, 'Light', componentDefinitions.lightProperties.decode());
    const world = await createScene(db, 'Lighting preview');
    const scene = await PropertyScene.fromDescriptor(world);
    await scene.instantiatePrefab(source.id, scene.root);
    await scene.instantiatePrefab(source.id, scene.root);
    const [first, second] = scene.root.children;
    const fill = await scene.addChild({ type: 'Light', props: { toDescriptor: () => ({
      lightType: 'spot', lightingMode: 'Physical', luminousFlux: 20,
    }) } }, 'Fill', scene.root);
    const child = await scene.addChild(undefined, 'Child', first);
    const key = await scene.addChild({ type: 'Light', props: { toDescriptor: () => ({
      lightType: 'directional', lightingMode: 'Physical', illuminance: 12,
    }) } }, 'Key', scene.root);
    await scene.setComponentPresence(key, 'Camera', componentDefinitions.cameraProperties.decode());
    const light = (node, id) => ({
      id, target: references.referenceFor(scene.root, node), enabled: true, color: [1, 0.25, 0.5, 1],
      useTemperature: true, temperatureK: 3000,
    });
    const a = { ...light(first, 'a'), lightType: 'point', lightingMode: 'Legacy', intensity: 2, enabled: false };
    const b = { ...light(second, 'b'), lightType: 'point', lightingMode: 'Legacy', intensity: 3 };
    const c = { ...light(fill, 'c'), lightType: 'spot', lightingMode: 'Physical', luminousFlux: 1200 };
    const d = { ...light(key, 'd'), lightType: 'directional', lightingMode: 'Physical', illuminance: 50 };
    const preset = (id, ...lights) => ({ id, name: id, version: 1, lights });
    const list = [preset('A', a, c), preset('B', b, { ...c, luminousFlux: 450 }), preset('D', d)];
    await scene.setLightingPresets(list);
    await scene.setLightingPresets([list[0]]);
    await scene.stepSceneHistory('undo');
    assert.deepEqual([...scene.saveErrors], []);
    const preview = scene.lightingPreview;
    const live = first.lightRuntime;
    live.color = [0.4, 0.6, 0.8, 0.2];
    fill.lightRuntime.luminousFlux = 123;
    second.lightDrawable.enabled = false;
    const before = () => [first, second, fill, key].map(n => [
      n.lightDrawable.enabled, [...n.lightColorChannels], n.lightRuntime.temperatureK, n.lightRuntime.useTemperature,
      n.lightRuntime.illuminance, n.lightRuntime.luminousFlux,
    ]);
    const baseline = before();
    const history = [scene.undoSceneLabel, scene.redoSceneLabel];
    const saved = JSON.stringify(scene.toDescriptor());
    const patch = t.mock.method(Http.default, 'patch');
    assert.ok(preview.start('A'), preview.blocked);
    assert.equal(first.lightDrawable.enabled, false);
    assert.ok(child.active);
    assert.deepEqual([...live.color], [2, 0.5, 1, 1]);
    assert.equal(fill.lightRuntime.luminousFlux, 1200);
    assert.equal(fill.sceneObject.components.Light.luminousFlux, 20);
    assert.ok(preview.start('B'));
    assert.deepEqual(before()[0], baseline[0]);
    assert.equal(second.lightDrawable.enabled, true);
    assert.equal(fill.lightRuntime.luminousFlux, 450);
    assert.ok(preview.start('D'));
    assert.deepEqual(before().slice(0, 3), baseline.slice(0, 3));
    assert.equal(key.lightRuntime.illuminance, 50);
    preview.exit();
    assert.deepEqual(before(), baseline);
    assert.deepEqual([scene.undoSceneLabel, scene.redoSceneLabel], history);
    assert.equal(JSON.stringify(scene.toDescriptor()), saved);
    assert.equal(patch.mock.callCount(), 0);
    assert.ok(preview.start('A'));
    preview.setAnimation(true);
    assert.deepEqual(before(), baseline);
    assert.equal(preview.start('B'), false);
    preview.setAnimation(false);
    scene.root.transformRuntime.enabled = false;
    assert.ok(preview.start('D'));
    assert.equal(key.active, false);
    assert.equal(key.lightRuntime.illuminance, 50);
    scene.root.transformRuntime.enabled = true;
    await scene.setDefaultCamera(key);
    assert.equal(preview.activeId, 'D');
    preview.exit();
    assert.equal(scene.defaultCameraNode, key);
    assert.deepEqual(before(), baseline);
    fill.lightRuntime.lightType = 'point';
    assert.equal(preview.start('A'), false);
    assert.equal(preview.failure.issues[0].entry, 'c');
    assert.deepEqual(before(), baseline);
    fill.lightRuntime.lightType = 'spot';
    assert.ok(preview.start('A'));
    const playback = new playbackModule.default(scene.root, {});
    playback.play();
    playback.pause();
    assert.equal(preview.activeId, undefined);
    assert.equal(first.lightDrawable.enabled, true);
    assert.equal(preview.start('A'), false);
    playback.stop();
    assert.ok(preview.start('B'));
    scene.setComponentProperty(fill, editing.lightTarget(fill.sceneObject.components.Light, 'luminousFlux'), 78);
    await scene.pendingSaves;
    assert.equal(preview.activeId, undefined);
    assert.equal(fill.lightRuntime.luminousFlux, 78);
    assert.ok(preview.start('A'));
    await scene.stepSceneHistory('undo');
    assert.equal(preview.activeId, undefined);
    assert.equal(fill.lightRuntime.luminousFlux, 20);
    assert.ok(preview.start('A'));
    await scene.deleteNode(first);
    assert.equal(preview.activeId, undefined);
    assert.equal(preview.start('A'), false);
    assert.equal(preview.failure.issues[0].entry, 'a');
    assert.equal(fill.lightRuntime.luminousFlux, 20);
    mobx.runInAction(() => { scene.selectedNode = second; });
    await preview.repair('a');
    assert.deepEqual([...scene.saveErrors], []);
    assert.ok(preview.start('A'));
    assert.equal(second.lightDrawable.enabled, false);
    await scene.stepSceneHistory('undo');
    assert.equal(preview.start('A'), false);
    await preview.repair('a', true);
    assert.equal(scene.lightingPresets[0].lights.length, 1);
    await scene.stepSceneHistory('undo');
    await scene.stepSceneHistory('undo');
    assert.ok(preview.start('A'));
    scene.removeScene();
    assert.equal(preview.activeId, undefined);
    assert.equal(fill.lightRuntime.luminousFlux, 20);
  } finally {
    await db.end();
  }
});

test('apply lighting commits definitions and sparse nested overrides atomically with one undo', async () => {
  const db = new Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT),
    user: process.env.DB_USER, database: process.env.DB_DATABASE,
  });
  await db.connect();
  try {
    const source = await createScene(db, 'Light source');
    const base = await PropertyScene.fromDescriptor(source);
    await base.setComponentPresence(base.root, 'Light', componentDefinitions.lightProperties.decode());
    const rig = await createScene(db, 'Light rig');
    const nested = await PropertyScene.fromDescriptor(rig);
    await nested.instantiatePrefab(source.id, nested.root);
    const world = await createScene(db, 'Apply lights');
    const scene = await PropertyScene.fromDescriptor(world);
    const add = (name, lightType) => scene.addChild({ type: 'Light', props: { toDescriptor: () =>
      ({ lightingMode: 'Physical', lightType, castShadows: false }) } }, name, scene.root);
    const spot = await add('Spot', 'spot');
    const sun = await add('Sun', 'directional');
    await scene.instantiatePrefab(rig.id, scene.root);
    await scene.instantiatePrefab(rig.id, scene.root);
    const [left, right] = scene.root.children.slice(2).map(n => n.children[0]);
    const props = n => n.sceneObject.components.Light;
    scene.setComponentProperty(left, editing.lightTarget(props(left), 'linear'), 0.25);
    await scene.pendingSaves;
    const capture = (n, id) => targets.capturePresetLight(n, references.referenceFor(scene.root, n), id, true);
    const list = [
      { ...capture(spot, 'spot'), luminousFlux: 1345, temperatureK: 3200, useTemperature: true },
      { ...capture(sun, 'sun'), illuminance: 333 },
      { ...capture(left, 'left'), color: [1,0.2,0.3,1] },
    ];
    const night = { version: 1, id: 'night', name: 'Night', lights: list };
    await scene.setLightingPresets([night,
      { ...night, id: 'off', name: 'Off', lights: [list[0], { ...list[2], enabled: false }] },
      { ...night, id: 'dim', name: 'Dim', lights: [{ ...list[2], intensity: 0.25 }] },
    ]);
    assert.deepEqual([...scene.saveErrors], []);
    const prior = scene.sceneUndo.length;
    for (const [id, reason] of [['off', /enablement/], ['dim', /multiplier/]]) {
      assert.ok(scene.lightingPreview.start(id));
      await scene.applyLightingPreset(id);
      assert.match(scene.saveErrors.get('apply-lighting'), reason);
      assert.equal(scene.lightingPreview.activeId, undefined);
      assert.equal(scene.sceneUndo.length, prior);
      assert.equal(spot.lightRuntime.luminousFlux, 800);
    }
    const apply = body => request('PATCH', '/api/scenes/' + world.id + '/lighting-presets/apply', body);
    const expected = [spot, left].map((node, i) => ({
      target: list[i * 2].target, objectId: node.sceneObject.id,
      layers: [scene.objects.get(node.sceneObject.id).components.get('Light'),
        ...inheritance.placementLayers(node).map(layer =>
          scene.savedOverride(layer.entry.modifier, layer.pathId, 'Light'))],
    }));
    const unsupported = { expected, presetId: 'off', expectedRevision: scene.lightingPresetsRevision };
    assert.equal((await apply(unsupported)).status, 422);
    assert.equal((await apply({ ...unsupported, token: 'invalid' })).status, 422);
    assert.equal((await apply({ expected, token: 'invalid' })).status, 409);
    assert.equal((await apply({ ...unsupported, expectedRevision: 0 })).status, 409);
    const stale = await PropertyScene.fromDescriptor(world);
    assert.ok(scene.lightingPreview.start('night'));
    assert.equal(capture(spot, 'spot').luminousFlux, 800);
    await scene.applyLightingPreset('night');
    assert.deepEqual([...scene.saveErrors], []);
    assert.equal(scene.lightingPreview.activeId, undefined);
    assert.equal(scene.sceneUndo.length, prior + 1);
    assert.equal(scene.undoSceneLabel, 'Undo Apply Lighting Preset');
    const verify = (s, applied) => {
      const local = targets.presetTargets(s.root, list).map(m => m.node);
      assert.equal(props(local[0]).luminousFlux, applied ? 1345 : 800);
      assert.equal(local[0].lightRuntime.temperatureK, applied ? 3200 : 6500);
      assert.equal(props(local[0]).useTemperature, applied);
      assert.equal(props(local[0]).castShadows, false);
      assert.equal(props(local[1]).illuminance, applied ? 333 : 100);
      assert.deepEqual([...props(local[2]).color], applied ? list[2].color : [1,1,1,1]);
      const layer = inheritance.placementLayers(local[2]).at(-1);
      const override = layer.entry.modifier.modifications.get(layer.pathId).sceneObject.Light;
      assert.deepEqual(structuredClone(mobx.toJS(override)), { linear: 0.25, ...(applied && {color: list[2].color}) });
    };
    verify(scene, true);
    verify(await PropertyScene.fromDescriptor(world), true);
    assert.deepEqual([...props(right).color], [1,1,1,1]);
    await scene.applyLightingPreset('night');
    assert.equal(scene.sceneUndo.length, prior + 1);
    await stale.applyLightingPreset('night');
    assert.match(stale.saveErrors.get('apply-lighting'), /changed/i);
    verify(stale, false);
    await scene.stepSceneHistory('undo');
    assert.deepEqual([...scene.saveErrors], []);
    verify(scene, false);
    verify(await PropertyScene.fromDescriptor(world), false);
    await scene.stepSceneHistory('redo');
    assert.deepEqual([...scene.saveErrors], []);
    verify(scene, true);
    const competing = await PropertyScene.fromDescriptor(world);
    const target = targets.presetTargets(competing.root, list)[1].node;
    competing.setComponentProperty(target, editing.lightTarget(props(target), 'illuminance'), 88);
    await competing.pendingSaves;
    await scene.stepSceneHistory('undo');
    assert.match(scene.saveErrors.get('scene-history'), /changed/i);
    assert.equal(scene.sceneUndo.length, prior + 1);
    const reloaded = await PropertyScene.fromDescriptor(world);
    const actual = targets.presetTargets(reloaded.root, list).map(m => props(m.node));
    assert.equal(actual[0].luminousFlux, 1345);
    assert.equal(actual[1].illuminance, 88);
    assert.deepEqual([...actual[2].color], list[2].color);
  } finally {
    await db.end();
  }
});
