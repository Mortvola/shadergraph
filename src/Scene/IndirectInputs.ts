import { descendants, referenceKey } from './SceneObjectReference';
import type { SceneInterface } from './Types/Types';
import type SceneNode from './Types/SceneNode';
import type Renderer from '../Renderer/Renderer';
import type TransformProps from '../Renderer/Properties/TransformProps';
import type LightProps from '../Renderer/Properties/LightProps';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type CubeProps from '../Renderer/Properties/CubeProps';
import type Material from '../Renderer/Materials/Material';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import type { Grid } from '../Renderer/Indirect/Probes';
import type { LightmapReceiver } from '../Renderer/Drawables/LightmapAtlas';
import type { Vec } from '../Renderer/Indirect/TriangleTree';
import { resolveGeometry } from '../Renderer/Drawables/Shapes/ShapeRegistry';
import { reflectance } from '../Renderer/Indirect/Reflectance';
import { captureIndirect } from '../Renderer/Indirect/Capture';

const lightFields = ['lightType','lightingMode','temperatureK','luminousFlux','illuminance','useTemperature',
  'sourceRadius','constant','linear','quadratic','spotRange','spotInnerAngle','spotOuterAngle'] as const;

type Watched = { onIndirectChange?: () => void };

// Only installed for an explicit bake or an existing saved result. Authored
// dependencies run under a MobX reaction, never in the draw loop.
export function indirectInputs(scene: SceneInterface, renderer: Renderer) {
  const root = scene.root!;
  const { assetId, intensity, rotation } = scene.environmentPreview;
  const environment = scene.environmentRuntime;
  const records: unknown[] = [[assetId,intensity,rotation,environment?.assetRevision]];
  const materials = new Map<Material,number>();
  const fixed = new Map<SceneNode,string>();
  const lightChecks: (() => boolean)[] = [];
  const watches = new Map<Watched,() => boolean>();
  const lights = [...renderer.scene.lights];
  const selected = new Set<typeof lights[number]>();
  let blocked: string | undefined;
  if (environment && !['ready','unassigned'].includes(environment.status)) {
    blocked = environment.error ?? 'Waiting for the environment.';
  }
  function finish(material: Material, id?: number) {
    const state = id && materialManager.captureState(id);
    if (state && (state.pending || state.editing)) blocked = 'Finish editing the material.';
    if (id && materialManager.getSaveError(id)) blocked = 'Resolve material save errors first.';
    if (material.hasMissingTextures || materialManager.getRenderError(id)) {
      blocked = 'Resolve missing materials or textures.';
    }
    if (!materials.has(material)) {
      materials.set(material,materials.size);
      const textures = material.captureTextures.map(t => {
        if (t?.updatingFlipY) blocked = 'Waiting for texture updates.';
        return t && [t.id,t.flipY];
      });
      const defaults = material.fragBindings?.defaults;
      records.push([id,textures,material.decal,material.pipeline.settings.transparent,
        defaults?.baseColor,defaults?.metallic,defaults?.Metallic,defaults?.emission]);
    }
    return materials.get(material);
  }

  for (const { node, address } of descendants(root,false)) {
    const c = node.sceneObject.components;
    const pose = c.Transform as TransformProps | undefined;
    if (!pose?.static.get() || !(c.Light || c.Mesh || c.Cube)) continue;
    const ancestry: unknown[] = [];
    let visible = true;
    for (let n: SceneNode | undefined = node; n; n = n.parent) {
      const t = n.sceneObject.components.Transform as TransformProps | undefined;
      const enabled = t?.enabled.get() ?? true;
      const render = n.renderNode;
      if (!watches.has(render)) watches.set(render, () => render.enabled === enabled);
      if (!enabled) { visible = false; break; }
      ancestry.push([n.sceneId,n.id,t?.translate.get(),t?.rotate.get(),t?.scale.get()]);
    }
    if (!visible) continue;
    const key = referenceKey(address);
    const render = node.renderNode;
    watches.set(render, () => render.enabled && render.isStatic);
    records.push([key,ancestry]);
    if (c.Light) {
      const props = c.Light as LightProps;
      const values = lightFields.map(k => props[k]);
      const color = [...props.color];
      records.push([values,color]);
      const light = lights.find(l => l.renderNode === render);
      if (!light) blocked = 'Waiting for a static light.';
      else {
        selected.add(light);
        lightChecks.push(() => {
          if (!light.enabled || light.props !== light.runtime) return false;
          for (let i = 0; i < lightFields.length; i++) if (light.props[lightFields[i]] !== values[i]) return false;
          const rgba = light.runtime.colorChannels;
          return rgba[0] === color[0] && rgba[1] === color[1] && rgba[2] === color[2];
        });
      }
    }
    const surface = (c.Mesh ?? c.Cube) as MeshProps | CubeProps | undefined;
    if (!surface) continue;
    const binding = node.probeSurface;
    if (!binding?.drawable || binding.loading) {
      blocked = 'Waiting for static geometry.';
      continue;
    }
    const mesh = 'geometry' in surface ? surface : undefined;
    if (mesh?.geometryError) {
      blocked = mesh.geometryError;
      continue;
    }
    const primary = surface.materialId.get() || undefined, edge = mesh?.edgeMaterialId.get() || undefined;
    const runtime = binding.runtime;
    const geometry = mesh?.geometry.settings;
    if ('geometry' in runtime && (!geometry || resolveGeometry(runtime.geometry).key !== resolveGeometry(geometry).key
      || runtime.edgeMaterialId !== (geometry.type === 'extrusion' || geometry.type === 'sweep' ? edge : undefined))) {
      blocked = 'Reset runtime geometry edits before baking.';
    }
    const material = runtime.material;
    watches.set(material, () => !material.writes && !material.pose && runtime.materialId === primary);
    const main = binding.drawable.authoredMaterial;
    const edgeOnly = 'edgeOnly' in runtime && runtime.edgeOnly;
    records.push([geometry,primary,edge,finish(main,edgeOnly ? edge : primary),
      binding.edgeDrawable && finish(binding.edgeDrawable.authoredMaterial,edge)]);
    if (main.decal || main.pipeline.settings.transparent
      || !binding.drawable.enabled || binding.drawable.emitter) continue;
    fixed.set(node,key);
  }

  const inputs = JSON.stringify(records);
  // Plain live checks. Recheck affected placements only on changes, including
  // inherited motion. Light sampling and environment writes bypass authoring.
  const invalid = new Set<Watched>();
  function watch() {
    for (const [source,check] of watches) {
      source.onIndirectChange = () => {
        if (check()) invalid.delete(source);
        else invalid.add(source);
      };
      source.onIndirectChange();
    }
    return () => { for (const source of watches.keys()) source.onIndirectChange = undefined; };
  }
  function current() {
    if (invalid.size || (environment && (intensity !== environment.intensity || rotation !== environment.rotation))) {
      return false;
    }
    for (let i = 0; i < lightChecks.length; i++) if (!lightChecks[i]()) return false;
    return true;
  }

  function layout() {
    const receivers: LightmapReceiver[] = [];
    const min: Vec = [Infinity,Infinity,Infinity], max: Vec = [-Infinity,-Infinity,-Infinity];
    for (const [node,key] of fixed) {
      const bounds = node.meshWorldBounds;
      const geometry = node.meshDrawable?.drawable.resource?.data;
      if (!bounds || !geometry) throw new Error('Static mesh unavailable.');
      if (!node.renderNode.invertible) continue;
      const sizes = [];
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k],bounds.min[k]);
        max[k] = Math.max(max[k],bounds.max[k]);
        sizes.push(bounds.max[k]-bounds.min[k]);
      }
      sizes.sort((a,b) => b-a);
      if (sizes[0]*sizes[1] >= 0.5) receivers.push({ key, geometry, transform: Array.from(node.renderNode.transform) });
    }
    if (!Number.isFinite(min[0])) throw new Error('Set Static on at least one visible opaque mesh.');
    const size: Vec = [0,0,0];
    for (let k = 0; k < 3; k++) {
      min[k] -= 0.15;
      max[k] += 0.15;
      size[k] = Math.min(16,Math.max(3,1+Math.ceil((max[k]-min[k])/0.3)));
    }
    const grid: Grid = { min,max,size };
    return { grid,receivers };
  }

  async function capture(device: GPUDevice, receivers: LightmapReceiver[], signal: AbortSignal) {
    const mapped = new Set(receivers.map(r => r.key));
    const { result } = await reflectance(device,materials.keys(),['baseColorMap','Surface']);
    signal.throwIfAborted();
    for (const [material,value] of result) {
      const emission = material.fragBindings?.defaults?.emission;
      if (Array.isArray(emission) && emission.length >= 3) value.emission = [emission[0],emission[1],emission[2]];
    }
    const snapshot = captureIndirect(root,{ lights: [...selected], include: node => fixed.has(node),
      receive: node => mapped.has(fixed.get(node)!), finish: material => result.get(material)! });
    if (!snapshot.lights.length && !snapshot.finishes.some(f => f.emission.some(x => x > 0))) {
      throw new Error('Set Static on a light or add a static emissive surface.');
    }
    return snapshot;
  }
  return { inputs, blocked, root, current, watch, layout, capture };
}
