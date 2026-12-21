import { isSceneObjectReference } from '../Scene/SceneObjectReference.ts';
import type { PositionPreview } from './AnimationPlayer';
import type { MaterialKey } from './Material';
import {
  axes, propertySpec, sample, targetKey, type Clip, type Curve, type Property, type PropertySpec, type PropertyTrack,
} from './Clip.ts';
import { pinnedParticleValues, readProperties, type Authored } from './Bindings.ts';
import { activeClips, type Sequence } from './Sequence.ts';
import type { ParticleSystemPropsInterface } from '../Renderer/ParticleSystem/ParticleSystemPropsInterface';
import type SceneNode from '../Scene/Types/SceneNode';

type Channel = { index: number, bit: number, curve: Curve };

// Curves belong to immutable clip revisions. A lone alpha curve still writes channel 3.
export function compileChannels(track: PropertyTrack, spec: PropertySpec) {
  const channels: Channel[] = [];
  for (let index = 0; index < spec.labels.length; index++) {
    const curve = track.channels[axes[index]];
    if (curve?.length) channels.push({ index, bit: 1 << index, curve });
  }
  return channels;
}

export type Input<S> = Channel & { source: S, clip: Clip, others?: Map<Clip, Curve> };

type Slot<S> = {
  property: Property, spec: PropertySpec, base: readonly number[], inputs: Input<S>[], written: number,
  row: number[], materialKey?: MaterialKey,
  readScalar?: () => number | undefined,
};

// Resolve runtime owners once. Material channels use stable arrays. Virtual controls keep their defaults.
function scalarReader(node: SceneNode, property: Property) {
  switch (property) {
    case 'exposureEV': case 'whiteBalanceK': case 'tint': {
      const camera = node.cameraRuntime!;
      return () => camera[property];
    }
    case 'enabled': {
      const transform = node.transformRuntime;
      return () => Number(transform.enabled);
    }
    case 'spotRange': case 'spotInnerAngle': case 'spotOuterAngle':
    case 'luminousFlux': case 'illuminance': case 'sourceRadius': case 'temperatureK':
    case 'constant': case 'linear': case 'quadratic': {
      const light = node.lightRuntime!;
      return () => light[property];
    }
    case 'emissionRate': {
      const emitter = node.particleRuntime!;
      return () => emitter.emissionRate;
    }
    case 'startSpeed': case 'lifetime': case 'gravityModifier': {
      const props = node.sceneObject.components.ParticleSystem as ParticleSystemPropsInterface;
      const emitter = props.emissions.runtime;
      return () => emitter.animationConstant(property);
    }
  }
}

// A slot groups all players writing the same property on this placement.
// Its four bits are local to the property, independent of how many shader fields exist.
export class Destination<S> {
  readonly slots: Slot<S>[] = [];
  readonly position: readonly number[];
  translate?: Slot<S>;
  rotate?: Slot<S>;
  scale?: Slot<S>;
  color?: Slot<S>;
  private readonly authored: Authored;
  private materialsLoaded = false;

  readonly node: SceneNode;
  overlay?: PositionPreview;
  // false requires sampling, true has no blend dependency. A paused blend
  // remembers the live inputs that may affect its keyed channels.
  private reusable: boolean | (number | undefined)[] = false;
  readonly preview: boolean;

  constructor(node: SceneNode, preview = false) {
    this.preview = preview;
    this.node = node;
    this.position = node.transformRuntime.position;
    this.authored = readProperties(node.sceneObject.components);
  }

  canReuse() {
    return typeof this.reusable === 'boolean' ? this.reusable : this.blendBases(this.reusable, false);
  }

  rememberPose(conflict: boolean, blended: boolean, pausedRepeat: boolean) {
    if (conflict) this.reusable = false;
    else if (!blended) this.reusable = true;
    else if (pausedRepeat) {
      const bases = Array.isArray(this.reusable) ? this.reusable : [];
      this.blendBases(bases, true);
      this.reusable = bases;
    } else this.reusable = false;
  }

  // The mixer can use a live base for a partially weighted numeric channel.
  // Unkeyed lanes are copied directly on every pass, even when the pose is reused.
  private blendBases(values: (number | undefined)[], capture: boolean) {
    let index = 0;
    for (const slot of this.slots) {
      if (!slot.written || slot.spec.discrete) continue;
      for (let i = 0; i < slot.row.length; i++) {
        if (!(slot.written & (1 << i))) continue;
        const value = slot.readScalar ? slot.readScalar() : slot.base[i];
        if (capture) values[index] = value;
        else if (values[index] !== value) return false;
        index++;
      }
    }
    return true;
  }

  createComponents(): Authored {
    return this.preview ? pinnedParticleValues(this.node, this.authored) : {};
  }

  bind(source: S, clip: Clip, track: PropertyTrack) {
    const property = track.target.property;
    let slot = this.slots.find(entry => entry.property === property);
    if (!slot) {
      // Observe material replacement only when a clip actually references a material.
      const materialKey = property.startsWith('material:') ? property as MaterialKey : undefined;
      if (materialKey && !this.materialsLoaded) {
        Object.assign(this.authored, this.node.animatedMaterials);
        this.materialsLoaded = true;
      }
      const authored = this.authored[property];
      if (!authored) return false;
      // These runtime vectors are updated in place, including on playback reset.
      const live = this.node.transformRuntime;
      const base = this.preview ? authored
        : materialKey ? this.node.materialChannels(materialKey) ?? authored
        : property === 'translate' ? this.position : property === 'rotate' ? live.rotation
        : property === 'scale' ? live.scale : property === 'color' ? this.node.lightColorChannels! : authored;
      const spec = propertySpec(property);
      const readScalar = !this.preview && spec.labels.length === 1 ? scalarReader(this.node, property) : undefined;
      const row = base.slice(0, spec.labels.length);
      slot = { property, spec, base, readScalar, materialKey, inputs: [], written: 0, row };
      if (property === 'translate' || property === 'rotate' || property === 'scale' || property === 'color') {
        this[property] = slot;
      }
      this.slots.push(slot);
    }
    // Mix once per player and channel. Most channels have only one contributing clip.
    for (const { index, bit, curve } of compileChannels(track, slot.spec)) {
      const input = slot.inputs.find(entry => entry.source === source && entry.index === index);
      if (!input) slot.inputs.push({ index, bit, curve, source, clip });
      else if (input.clip === clip) input.curve = curve;
      else (input.others ??= new Map()).set(clip, curve);
    }
    return true;
  }
}

// Pinned editor previews use the same curve layout. Keep draft edits and authored
// fallbacks in the editor so paused edits don't require recompiling a sequence.
export function compilePreview(tree: { root: Sequence, sequences: Map<number, Sequence> }) {
  type Track = { id: string, spec: PropertySpec, channels: Channel[] };
  type Row = { spec: PropertySpec, values: number[], conflicts: number };
  const tracks = new Map<Clip, Track[]>();
  for (const { clip } of tree.sequences.values()) {
    tracks.set(clip, clip.tracks.filter(track => isSceneObjectReference(track.target)).map(track => {
      const spec = propertySpec(track.target.property);
      return { id: targetKey(track.target), spec, channels: compileChannels(track, spec) };
    }));
  }
  return (time: number) => {
    const sampled = new Map<string, Row>();
    let conflicts = 0;
    for (const [clip, times] of activeClips(tree.root, time)) {
      for (const track of tracks.get(clip)!) {
        let row = sampled.get(track.id);
        if (!row) {
          row = { spec: track.spec, values: [], conflicts: 0 };
          sampled.set(track.id, row);
        }
        for (const { index, bit, curve } of track.channels) {
          if (row.conflicts & bit) continue;
          if (row.values[index] !== undefined || times.length > 1) {
            row.conflicts |= bit;
            conflicts++;
          }
          row.values[index] = sample(curve, times[0])!;
        }
      }
    }
    return { sampled, conflicts };
  };
}
