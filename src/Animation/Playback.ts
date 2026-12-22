import {
  type IComputedValue, autorun, computed, createAtom, makeObservable, observable, runInAction, untracked,
} from 'mobx';
import type SceneNode from '../Scene/Types/SceneNode';
import type ParticleSystem from '../Renderer/ParticleSystem/ParticleSystem';
import type SceneGraph from '../Renderer/Drawables/SceneNodes/SceneGraph';
import type ClipLibrary from '../AnimationEditor/ClipLibrary';
import AnimationPlayer, { type Position, type PositionPreview } from './AnimationPlayer';
import {
  descendants, isSceneObjectReference, referenceFor, SceneReferenceIndex,
} from '../Scene/SceneObjectReference';
import { cameraStatus, type TrackedReference } from '../Scene/ReferenceRemapper';
import { Destination, type Input } from './TrackBindings';
import {
  addressKey, constrainValue, rootPosition, sample, type Clip, type PropertySpec, type PropertyTrack,
} from './Clip';
import {
  SequenceSamples, compileSequence, crossings, dispatchCrossing, type Crossing, type Sequence,
} from './Sequence';
import { MachineTimeline, machineSpan, mix, type Machine, type Part } from './Machine';
import { seededRandom, Simulation } from './Simulation';

type PlayerCommand = {
  timeline?: MachineTimeline, restart?: boolean, rateOnly?: boolean, speed: number, start: number,
  offset: number, playing: boolean, clipId: number | null,
};
type Source = {
  commandsChanged: ReturnType<typeof createAtom>,
  samples?: Samples, sampleTime?: number, hasEvents: boolean,
  machine?: Machine, sequences: Map<number, Sequence>, clips: Map<number, Clip>, events: PlayerCommand[], span: number,
};
type TrackInput = { source: Source, clip: Clip, track: PropertyTrack, address: string };
type PlayerPlan = { source: Source, tracks: TrackInput[], missing: number, invalid: number };
const rootAddress = addressKey(rootPosition);
type Owner = {
  node: SceneNode,
  player: AnimationPlayer,
  plan: IComputedValue<PlayerPlan>,
  addresses?: IComputedValue<SceneReferenceIndex>,
};
type Binding = {
  inputs: TrackInput[],
  materialOnly: boolean,
  result: IComputedValue<{ destination: Destination<Source>, missing: number }>,
};

function sameEmitters(systems: Iterable<ParticleSystem>, previous: ParticleSystem[]) {
  let index = 0;
  for (const system of systems) {
    if (system !== previous[index++]) return false;
  }
  return index === previous.length;
}

function sameInputs(previous: TrackInput[], next: TrackInput[]) {
  return previous === next || (previous.length === next.length && previous.every((input, i) => input === next[i]));
}

function compileBinding(node: SceneNode, inputs: TrackInput[], preview: boolean): Binding {
  const result = computed(() => {
    const destination = new Destination<Source>(node, preview);
    let missing = 0;
    for (const { source, clip, track } of inputs) {
      if (!destination.bind(source, clip, track)) missing++;
    }
    return { destination, missing };
  });
  const materialOnly = inputs.every(input => input.track.target.property.startsWith('material:'));
  return { inputs, result, materialOnly };
}

export type Solo = {
  node: SceneNode, clip: Clip, time: number, playing: boolean,
  seek: (time: number) => void, toggle: () => void, stop: () => void,
  overlays: { node: SceneNode, preview: PositionPreview }[],
};

// Speed changes can arrive every frame. Search only when replaying older commands.
function eventIndex(events: PlayerCommand[], time: number) {
  let lo = 0, hi = events.length;
  if (events[hi - 1].start <= time) return hi - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[mid].start <= time) lo = mid;
    else hi = mid;
  }
  return lo;
}

function elapsedAt(event: PlayerCommand, time: number) {
  return event.offset + (event.playing ? (time - event.start) * event.speed : 0);
}

function stateAt(source: Source, time: number) {
  const event = source.events[eventIndex(source.events, time)];
  if (event.clipId === null) return;
  const elapsed = elapsedAt(event, time);
  const pose = event.timeline?.pose(elapsed);
  const clipId = pose?.state.clipId ?? event.clipId;
  const clip = source.clips.get(clipId);
  if (!clip) return;
  const local = localTime(clip, pose?.elapsed ?? elapsed);
  return { clip, clipId, time: local, elapsed, pose, timeline: event.timeline,
    playing: event.playing && (event.timeline ? elapsed < event.timeline.endTime(elapsed)
      : clip.loop || local < clip.duration) };
}

function localTime(clip: Clip, time: number) {
  return clip.loop ? time % clip.duration : Math.min(clip.duration, time);
}

// A direct clip needs only a local time. Only nested parts need a clip lookup.
type SamplePart = Part & { clip?: Clip, local?: number, nested?: SequenceSamples };
type Samples = { parts: SamplePart[], layers: SamplePart[], singlePart?: SamplePart };

function preparePart(part: SamplePart, tree?: Sequence) {
  part.clip = tree?.clip;
  if (!tree) {
    part.nested = undefined;
    return;
  }
  const local = part.holdEnd ? tree.clip.duration : localTime(tree.clip, part.time);
  part.local = local;
  if (tree.children.length) (part.nested ??= new SequenceSamples()).update(tree, local);
  else part.nested = undefined;
}

function samplesAt(source: Source, time: number): Samples | undefined {
  const event = source.events[eventIndex(source.events, time)];
  if (event.clipId === null) return;
  const elapsed = elapsedAt(event, time);
  const samples: Samples = source.samples ?? { parts: [], layers: [] };
  const { parts, layers } = samples;
  if (!event.timeline) {
    const tree = source.sequences.get(event.clipId);
    if (!tree) return;
    const part = parts[0] ??= { clipId: event.clipId, time: elapsed, weight: 1 };
    part.clipId = event.clipId;
    part.time = elapsed;
    preparePart(part, tree);
    samples.singlePart = part;
  } else {
    const { state } = event.timeline.pose(elapsed, samples);
    if (!source.clips.has(state.clipId)) return;
    for (const part of parts) preparePart(part, source.sequences.get(part.clipId));
    for (const layer of layers) preparePart(layer, source.sequences.get(layer.clipId));
    samples.singlePart = parts.length === 1 && !layers.length ? parts[0] : undefined;
  }
  return samples;
}

// One synchronous reader per evaluation, shared by all calls to mix.
// It never escapes the sampling pass or retains a removed player.
class ChannelReader {
  input!: Input<Source>;
  spec!: PropertySpec;
  contested = false;

  read = (part: SamplePart) => {
    const { input, spec } = this;
    const samples = part.nested;
    if (!samples) {
      if (!part.clip) return;
      const curve = part.clip === input.clip ? input.curve : input.others?.get(part.clip);
      return curve && constrainValue(spec, sample(curve, part.local!)!);
    }
    if (!input.others) {
      const row = samples.get(input.clip);
      if (!row) return;
      if (!row.repeated) return constrainValue(spec, sample(input.curve, row.time)!);
      this.contested = true;
      return;
    }
    let value: number | undefined;
    for (const { clip, time, repeated } of samples.active) {
      const curve = clip === input.clip ? input.curve : input.others.get(clip);
      if (!curve) continue;
      if (value !== undefined || repeated) {
        this.contested = true;
        return;
      }
      value = constrainValue(spec, sample(curve, time)!);
    }
    return value;
  };
}

const ignoreDrag = () => ({ move() {}, finish() {} });

// Resolve the expanded tree once per binding change. No scene fields or
// component descriptors are used as playback state.
export default class Playback {
  // Temporal effects must also reset on a forward seek or a restart at the same time.
  timelineRevision = 0;
  active = false;
  playing = false;
  time = 0;
  rate = 1;
  get duration() {
    this.spanChanged.reportObserved();
    let duration = 0;
    for (const source of this.sources.values()) {
      const last = source.events[source.events.length - 1];
      duration = Math.max(duration, last.start + Math.max(0, source.span - last.offset) / last.speed);
    }
    return duration;
  }

  private spanChanged = createAtom('Playback span');
  warning = '';
  lastEvent = '';
  private initial = false;
  catchingUp = false;
  solo?: Solo;
  private previous?: number;
  private finished = false;
  private sources = new Map<AnimationPlayer, Source>();
  private revision = observable.box(0);
  private targets = new Map<SceneNode, Destination<Source>>();
  private destinations: Destination<Source>[] = [];
  private simulation = new Simulation();
  private dispose?: () => void;
  private overlays = new Map<SceneNode, PositionPreview>();
  private emitters: ParticleSystem[] = [];
  private displayedTime?: number;
  private pendingPoseChange = false;

  constructor(readonly root: SceneNode, private library: ClipLibrary) {
    makeObservable(this, {
      active: observable, playing: observable, time: observable, rate: observable,
      duration: computed, warning: observable, lastEvent: observable, catchingUp: observable, solo: observable.ref,
    });
  }

  // Clip revisions and player settings affect sequences and command history.
  // Hierarchy and renderer changes only affect where those sequences write.
  private compilePlayer(player: AnimationPlayer, commandsChanged: ReturnType<typeof createAtom>,
    preview?: Clip): PlayerPlan {
    let missing = 0;
    const settings = player.bindingSettings;
    commandsChanged.reportObserved();
    const graph = settings.bindingMachine;
    const clips = new Map<number, Clip>();
    const speed = preview ? 1 : player.runtime.speed;
    const machine = !preview && graph?.enabled ? graph : undefined;
    const previous = preview ? undefined : this.sources.get(player);
    const entry = machine?.states.find(state => state.id === machine.entry);
    const clipId = preview ? 0 : entry?.clipId ?? settings.autoplay;
    const reuse = previous && previous.machine === machine && previous.events[0].clipId === clipId;
    const events: PlayerCommand[] = reuse ? previous.events.slice()
      : [{ speed, start: 0, offset: 0, playing: true, clipId }];
    // Keep earlier commands seekable without binding every asset in the project.
    if (preview) clips.set(0, { ...preview, loop: false });
    else for (const { clipId: id } of machine ? [...machine.states, ...machine.layers] : events) {
      if (id === null || clips.has(id)) continue;
      const clip = this.library.find(id)?.clip;
      if (clip) clips.set(id, clip);
      else missing++;
    }
    let span = 0;
    const sequences = new Map<number, Sequence>();
    const reachable = new Set<Clip>();
    let hasEvents = false;
    for (const [id, clip] of clips) {
      span = Math.max(span, clip.duration);
      const tree = compileSequence(id, clip, child => this.library.find(child)?.clip);
      sequences.set(id, tree.root);
      hasEvents ||= tree.root.hasEvents;
      missing += tree.missing;
      for (const item of tree.sequences.values()) reachable.add(item.clip);
    }
    if (machine) {
      span = Math.max(span, machineSpan(machine, id => clips.get(id)?.duration ?? 0));
      const rebuilt = new Map<MachineTimeline, MachineTimeline>();
      for (let i = 0; i < events.length; i++) {
        const event = events[i];
        if (event.clipId === null) continue;
        const prior = event.timeline;
        const timeline = (prior && rebuilt.get(prior)) ?? new MachineTimeline(machine, clips, prior);
        if (prior) rebuilt.set(prior, timeline);
        events[i] = { ...event, timeline };
      }
    }
    const source = { commandsChanged, span, events, clips, sequences, machine, hasEvents };
    const tracks: TrackInput[] = [];
    let invalid = 0;
    for (const clip of reachable) {
      for (const track of clip.tracks) {
        // Invalid IDs such as NaN serialize to null and could otherwise bind to self.
        if (!isSceneObjectReference(track.target)) {
          invalid++;
          continue;
        }
        tracks.push({ source, clip, track, address: addressKey(track.target) });
      }
    }
    return { source, tracks, missing, invalid };
  }

  private owners(cache: WeakMap<SceneNode, Owner>, root: SceneNode, preview?: Clip) {
    const owners: Owner[] = [];
    for (const { node } of preview ? [{ node: root }] : descendants(root, false)) {
      const player = node.sceneObject.components.AnimationPlayer;
      if (!(player instanceof AnimationPlayer)) {
        cache.delete(node);
        continue;
      }
      let owner = cache.get(node);
      if (owner?.player !== player) {
        const commandsChanged = createAtom('Player clip commands');
        owner = {
          node, player,
          plan: computed(() => this.compilePlayer(player, commandsChanged, preview)),
        };
        cache.set(node, owner);
      }
      owners.push(owner);
    }
    return owners;
  }

  private layout(owners: Owner[]) {
    const sources = new Map<AnimationPlayer, Source>();
    const groups = new Map<SceneNode, TrackInput[]>();
    let clips = 0, invalid = 0, ambiguous = 0, missing = 0;
    for (const owner of owners) {
      const { player, plan, node } = owner;
      const compiled = plan.get();
      sources.set(player, compiled.source);
      clips += compiled.missing;
      invalid += compiled.invalid;
      if (!compiled.tracks.length) continue;
      // Self-only players never need a second walk of their descendants.
      let nodes: SceneReferenceIndex | undefined;
      for (const input of compiled.tracks) {
        if (input.address !== rootAddress && !nodes) {
          owner.addresses ??= computed(() => new SceneReferenceIndex(descendants(node, false)));
          nodes = owner.addresses.get();
        }
        const target = input.address === rootAddress ? node : nodes!.lookup(input.address);
        if (target === null) { ambiguous++; continue; }
        if (!target) { missing++; continue; }
        const inputs = groups.get(target);
        if (inputs) inputs.push(input);
        else groups.set(target, [input]);
      }
    }
    return { sources, groups, clips, invalid, ambiguous, missing };
  }

  // Hold transform targets movable between keys and while paused, even
  // before the first sampled pose. Only binding changes visit this list.
  private replaceTargets(next = new Map<SceneNode, Destination<Source>>()) {
    for (const node of this.targets.keys()) {
      if (!next.has(node)) node.renderNode.setTransformBound(false);
    }
    for (const [node, dest] of next) {
      node.renderNode.setTransformBound(!!(dest.translate || dest.rotate || dest.scale));
    }
    this.targets = next;
    this.destinations = [...next.values()];
  }

  private rebuild(layout: ReturnType<Playback['layout']>, bindings: Map<SceneNode, Binding>, solo: boolean) {
    const old = this.sources;
    const { sources, groups } = layout;
    let incompatible = 0;
    const targets = new Map<SceneNode, Destination<Source>>();
    let resetSimulation = old !== sources;
    for (const node of bindings.keys()) if (!groups.has(node)) bindings.delete(node);
    for (const [node, inputs] of groups) {
      let binding = bindings.get(node);
      if (!binding || !sameInputs(binding.inputs, inputs)) {
        binding = compileBinding(node, inputs, solo);
        bindings.set(node, binding);
      }
      const result = binding.result.get();
      incompatible += result.missing;
      if (result.destination.slots.length) targets.set(node, result.destination);
      if (!binding.materialOnly && this.targets.get(node) !== targets.get(node)) resetSimulation = true;
    }
    if (!solo && old !== sources) {
      for (const player of old.keys()) {
        if (sources.has(player)) continue;
        player.runtime.bind();
        untracked(() => player.resetRuntime());
      }
      for (const [player, source] of sources) {
        if (old.get(player) === source) continue;
        player.runtime.bind({
          changeSpeed: speed => this.changeSpeed(source, speed),
          control: (command, id) => this.control(player, command, id),
          getParameter: id => {
            const event = source.events[eventIndex(source.events, this.time)];
            return event.timeline?.parameterAt(elapsedAt(event, this.time), id);
          },
          setParameter: (name, value) => this.setParameter(player, name, value),
        });
      }
    }
    untracked(() => {
      for (const [node, overlay] of this.overlays) {
        if (targets.has(node)) continue;
        if (node.positionPreview === overlay) node.setPositionPreview();
        this.overlays.delete(node);
      }
      this.replaceTargets(targets);
      this.sources = sources;
      this.notify();
      if (resetSimulation) this.simulation.invalidate();
      this.bindingWarning = layout.clips || layout.invalid || layout.ambiguous || layout.missing || incompatible ? [
        layout.clips && layout.clips + ' missing or circular clip' + (layout.clips === 1 ? '' : 's'),
        layout.invalid && layout.invalid + ' invalid reference' + (layout.invalid === 1 ? '' : 's'),
        layout.ambiguous && layout.ambiguous + ' ambiguous target' + (layout.ambiguous === 1 ? '' : 's'),
        layout.missing && layout.missing + ' missing object' + (layout.missing === 1 ? '' : 's'),
        incompatible && incompatible + ' missing or incompatible ' + (incompatible === 1 ? 'property' : 'properties'),
      ].filter(Boolean).join(' · ') : '';
      runInAction(() => {
        if (old !== sources) this.spanChanged.reportChanged();
        this.warning = this.bindingWarning;
      });
      // A paused scene might never receive another transport tick.
      if (!solo && this.displayedTime !== undefined) this.apply(this.time);
    });
  }

  private bindingWarning = '';
  private savedSources?: Map<AnimationPlayer, Source>;

  private watch() {
    this.dispose?.();
    this.dispose = undefined;
    this.release();
    this.previous = undefined;
    this.simulation.invalidate();
    const root = this.solo?.node ?? this.root;
    const preview = this.solo?.clip;
    if (!this.active && !preview) return;
    // One reaction per session. Computed plans become unobserved on removal
    // or stop, including destinations that are waiting for a missing field.
    const cache = new WeakMap<SceneNode, Owner>();
    const owners = computed(() => this.owners(cache, root, preview));
    const layout = computed(() => this.layout(owners.get()));
    const bindings = new Map<SceneNode, Binding>();
    this.dispose = autorun(() => this.rebuild(layout.get(), bindings, !!preview));
  }

  private releasePinned() {
    for (const { node, preview } of this.solo?.overlays ?? []) {
      if (node.positionPreview === preview) node.setPositionPreview();
    }
  }

  pin(solo?: Solo) {
    const previous = this.solo;
    if (previous === solo) return;
    if (!previous && solo) {
      this.root.scene.lightingPreview?.setPlayback(true);
      this.root.scene.cancelCameraPilot?.();
    }
    const changed = previous?.node !== solo?.node || previous?.clip !== solo?.clip;
    if (changed || !!previous !== !!solo) this.timelineRevision++;
    if (previous && changed) this.releasePinned();
    else if (previous && solo) {
      // Scrubbing replaces the overlays every frame, usually in the same order.
      for (let i = 0; i < previous.overlays.length; i++) {
        const { node, preview } = previous.overlays[i];
        if (solo.overlays[i]?.node === node || node.positionPreview !== preview) continue;
        if (!solo.overlays.some(entry => entry.node === node)) node.setPositionPreview();
      }
    }
    if (!previous && solo) this.savedSources = this.sources;
    if (previous && !solo) {
      if (!this.active) this.root.scene.lightingPreview?.setPlayback(false);
      this.sources = this.savedSources ?? new Map();
      this.savedSources = undefined;
    }
    runInAction(() => { this.solo = solo; });
    if (changed) {
      this.watch();
      if (!solo && this.active) this.apply(this.time);
      if (!solo && !this.active) runInAction(() => {
        this.warning = '';
        this.catchingUp = false;
        this.sources.clear();
        this.replaceTargets();
        this.spanChanged.reportChanged();
      });
    }
  }

  get shaderTime() {
    return this.solo?.time ?? (this.active ? this.time : undefined);
  }

  get span() {
    if (this.active) return this.duration;
    let duration = 0;
    for (const { node } of descendants(this.root)) {
      const player = node.sceneObject.components.AnimationPlayer;
      if (!(player instanceof AnimationPlayer)) continue;
      const machine = player.machine.get();
      const speed = player.speed.get();
      if (machine?.enabled) {
        const span = machineSpan(machine, id => this.library.find(id)?.clip.duration ?? 0);
        duration = Math.max(duration, span / speed);
      }
      const entries = machine?.enabled ? [...machine.states, ...machine.layers] : [{ clipId: player.autoplay.get() }];
      for (const { clipId } of entries) {
        if (clipId === null) continue;
        const clip = this.library.find(clipId)?.clip;
        if (clip) duration = Math.max(duration, clip.duration / speed);
      }
    }
    return duration;
  }

  setRate(rate: number) {
    if (Number.isFinite(rate) && rate > 0) runInAction(() => { this.rate = rate; });
  }

  private readonly shot = observable.box<TrackedReference | undefined>(undefined, { deep: false });

  get activeCamera() { return this.shot.get()?.current.node; }

  get activeCameraStatus() { return cameraStatus(this.shot.get()); }

  // Output View follows the saved choice only outside a session. Never substitute
  // a different placement when the current camera becomes unavailable.
  get outputCameraStatus() {
    return this.active ? this.activeCameraStatus : this.root.scene.defaultCameraStatus;
  }

  get outputCameraRuntime() {
    return this.active ? this.activeCamera?.cameraRuntime : this.root.scene.defaultCameraRuntime;
  }

  private replaceShot(next?: TrackedReference) {
    this.shot.get()?.dispose();
    runInAction(() => this.shot.set(next));
  }

  setActiveCamera(node: SceneNode): boolean {
    const scene = this.root.scene;
    if (!this.active || scene.root !== this.root || !scene.cameraPlacements.has(node) || !node.cameraRuntime?.active) {
      return false;
    }
    if (node === this.activeCamera) return true;
    const address = referenceFor(this.root, node);
    if (!address) return false;
    const next = scene.references.track([this.root], address);
    if (next.current.node !== node) {
      next.dispose();
      return false;
    }
    this.replaceShot(next);
    return true;
  }

  play() {
    const starting = !this.active;
    if (starting) {
      this.root.scene.lightingPreview?.setPlayback(true);
      this.root.scene.cancelCameraPilot?.();
    }
    if (starting || this.finished) {
      this.timelineRevision++;
      this.root.resetRuntime();
      const scene = this.root.scene;
      if (scene.root === this.root) scene.environmentRuntime?.reset();
      const address = scene.defaultCamera;
      this.replaceShot(address && scene.root === this.root && scene.rootStack.length === 1
        ? scene.references.track([this.root], address) : undefined);
    }
    if (this.finished) {
      this.finished = false;
      this.initial = true;
      this.simulation.invalidate();
      runInAction(() => { this.time = 0; });
      this.syncSpeeds();
    }
    this.previous = undefined;
    runInAction(() => { this.active = true; this.playing = true; });
    if (starting) {
      this.initial = true;
      this.root.scene.finishPropertyEdits?.();
      this.watch();
    }
  }

  pause() {
    runInAction(() => { this.playing = false; });
    this.previous = undefined;
  }

  seek(time: number) {
    if (!Number.isFinite(time)) return;
    this.timelineRevision++;
    this.finished = false;
    if (!this.active) this.play();
    this.initial = false;
    this.pause();
    runInAction(() => { this.time = Math.max(0, time); });
    this.syncSpeeds();
    this.apply(this.time);
  }

  stop() {
    this.timelineRevision++;
    this.replaceShot();
    this.finished = false;
    this.dispose?.();
    this.dispose = undefined;
    this.release();
    this.releasePinned();
    for (const player of (this.savedSources ?? this.sources).keys()) player.runtime.bind();
    if (this.active) {
      this.root.resetRuntime();
      if (this.root.scene.root === this.root) this.root.scene.environmentRuntime?.reset();
    }
    this.emitters = [];
    this.sources.clear();
    this.replaceTargets();
    this.savedSources = undefined;
    this.previous = undefined;
    this.simulation.invalidate();
    runInAction(() => {
      this.active = this.playing = this.catchingUp = false;
      this.time = 0;
      this.spanChanged.reportChanged();
      this.lastEvent = '';
      this.warning = '';
      this.solo = undefined;
      this.root.scene.lightingPreview?.setPlayback(false);
    });
  }

  private changeSpeed(source: Source, speed: number) {
    const time = this.time;
    const events = source.events;
    const index = eventIndex(events, time);
    const previous = events[index];
    source.sampleTime = undefined;
    // Preserve pause, stop, machine inputs and any restart at this exact time.
    // The pose and all earlier simulation ticks are unchanged.
    events.length = index + 1;
    if (previous.start === time) {
      if (previous.rateOnly && events[index - 1].speed === speed) events.pop();
      else previous.speed = speed;
    } else events.push({
      rateOnly: true, start: time, speed, offset: elapsedAt(previous, time), playing: previous.playing,
      clipId: previous.clipId, timeline: previous.timeline,
    });
    this.spanChanged.reportChanged();
  }

  private syncSpeeds() {
    for (const [player, source] of this.savedSources ?? this.sources) {
      player.runtime.restoreSpeed(source.events[eventIndex(source.events, this.time)].speed);
    }
  }

  private notify() {
    runInAction(() => this.revision.set(this.revision.get() + 1));
  }

  status(player: AnimationPlayer) {
    this.revision.get();
    const source = this.sources.get(player);
    return source && stateAt(source, this.time);
  }

  setParameter(player: AnimationPlayer, name: string, value: number) {
    if (this.solo || !Number.isFinite(value)) return;
    const source = this.sources.get(player);
    const parameter = source?.machine?.parameters.find(p => p.name === name);
    const state = this.status(player);
    if (!source || !state?.timeline || !parameter) return;
    source.sampleTime = undefined;
    state.timeline.set(state.elapsed, parameter.id, value);
    const destination = state.timeline.pose(state.elapsed);
    if (!this.initial && this.playing && state.playing && destination.state.id !== state.pose?.state.id) {
      const tree = this.sources.get(player)?.sequences.get(destination.state.clipId);
      if (tree) for (const hit of crossings(tree, -1, 0)) {
        runInAction(() => { this.lastEvent = hit.cue.name; });
        dispatchCrossing({ ...hit, elapsed: state.elapsed }, player, false);
      }
    }
    this.displayedTime = undefined;
    this.simulation.invalidate();
    this.apply(this.time);
  }

  control(player: AnimationPlayer, command: 'play' | 'pause' | 'stop', clipId?: number) {
    if (this.solo) return;
    if (!this.active) this.play();
    const source = this.sources.get(player);
    if (!source) return;
    const current = stateAt(source, this.time);
    const initial = source.events[0].clipId;
    const id = command === 'stop' ? null : source.machine ? initial : clipId ?? current?.clipId ?? initial;
    const bindClip = id !== null && !source.machine && !source.clips.has(id);
    if (bindClip && !this.library.find(id)?.clip) throw new RangeError('Unknown animation clip');
    const resume = current && (current.timeline ? current.elapsed < current.timeline.endTime(current.elapsed)
      : id === current.clipId && current.time < current.clip.duration);
    const event = {
      restart: command === 'play' && !resume, speed: player.runtime.speed, start: this.time,
      timeline: source.machine && id
        ? (resume && current.timeline) || new MachineTimeline(source.machine, source.clips) : undefined,
      offset: resume ? current.elapsed : 0, playing: command === 'play', clipId: id,
    };
    const events = source.events;
    const index = eventIndex(events, this.time);
    events.length = index && events[index].start === this.time ? index : index + 1;
    events.push(event);
    source.sampleTime = undefined;
    this.spanChanged.reportChanged();
    this.finished = false;
    if (bindClip) source.commandsChanged.reportChanged();
    if (event.restart && !this.initial) this.deliver(player, this.sources.get(player)!, this.time, this.time, true);
    this.displayedTime = undefined;
    this.simulation.invalidate();
    if (command === 'play' && !this.playing) this.play();
    this.apply(this.time);
  }

  private deliver(player: AnimationPlayer, source: Source, from: number, to: number, start = false) {
    if (!source.hasEvents) return;
    // A seek can put previously recorded player commands ahead of the playhead.
    const events = source.events;
    for (let i = eventIndex(events, from); i < events.length; i++) {
      const event = events[i];
      if (event.start > to) break;
      const next = source.events[i + 1]?.start ?? Infinity;
      if (!event.playing || next <= from || next === event.start) continue;
      if (event.clipId === null) continue;
      const includeStart = (start || event.start > from) && (i === 0 || event.restart || this.initial);
      const lower = includeStart ? -1 : event.offset + (Math.max(event.start, from) - event.start) * event.speed;
      const upper = event.offset + (Math.min(next, to) - event.start) * event.speed;
      // Keep the first batch and append any later layer or transition events.
      // Gather before dispatch: event handlers can change playback synchronously.
      let hits: Crossing[] | undefined;
      if (event.timeline) {
        for (const range of event.timeline.intervals(lower, upper)) {
          const sequence = source.sequences.get(range.clipId);
          if (!sequence?.hasEvents) continue;
          const batch = crossings(sequence, range.from, range.to, range.cutoff);
          if (!batch.length) continue;
          for (const hit of batch) hit.elapsed += range.start;
          if (hits) { for (const hit of batch) hits.push(hit); }
          else hits = batch;
        }
        if (hits && hits.length > 1) hits.sort((a, b) => a.elapsed - b.elapsed);
      } else {
        const sequence = source.sequences.get(event.clipId);
        if (sequence?.hasEvents) hits = crossings(sequence, lower, upper);
      }
      if (!hits) continue;
      for (const hit of hits) {
        runInAction(() => { this.lastEvent = hit.cue.name; });
        dispatchCrossing(hit, player, false);
      }
    }
  }

  private release() {
    this.pendingPoseChange = false;
    this.displayedTime = undefined;
    for (const [node, value] of this.overlays) {
      if (node.positionPreview === value) node.setPositionPreview();
    }
    this.overlays.clear();
  }

  pose(node: SceneNode) {
    this.revision.get();
    return this.overlays.get(node);
  }

  private apply(time: number, intermediate = false) {
    const reader = new ChannelReader();
    let repeated = true;
    for (const source of this.sources.values()) {
      if (source.sampleTime === time) continue;
      source.samples = samplesAt(source, time);
      source.sampleTime = time;
      repeated = false;
    }
    const pausedRepeat = repeated && !intermediate && !this.playing;
    let conflicts = 0;
    let changed = this.pendingPoseChange;
    for (let d = 0; d < this.destinations.length; d++) {
      const dest = this.destinations[d];
      const node = dest.node;
      const reuse = repeated && dest.canReuse();
      const before = conflicts;
      let active = false;
      let layoutChanged = false;
      let dirty = false;
      let blended = false;
      for (let s = 0; s < dest.slots.length; s++) {
        const slot = dest.slots[s];
        const { base, spec, inputs, row } = slot;
        let written = reuse ? slot.written : 0;
        let contested = 0;
        if (!reuse) {
          reader.spec = spec;
          for (let j = 0; j < inputs.length; j++) {
            const input = inputs[j];
            const { index: i, bit } = input;
            if (contested & bit) continue;
            const state = input.source.samples;
            if (!state) continue;
            const single = state.singlePart;
            if (!input.others && single && single.clip !== input.clip && !single.nested?.get(input.clip)) continue;
            if (!state.singlePart) blended = true;
            reader.input = input;
            reader.contested = false;
            const fallback = slot.readScalar ? slot.readScalar() : base[i];
            const result = mix(fallback, spec.discrete, state.parts, state.layers, reader.read);
            if (reader.contested || (result !== undefined && (written & bit))) {
              conflicts++;
              contested |= bit;
              written &= ~bit;
              continue;
            }
            if (result === undefined) continue;
            const value = constrainValue(spec, result);
            if (row[i] !== value) {
              row[i] = value;
              dirty = true;
            }
            written |= bit;
          }
        }
        // Unkeyed and contested axes continue to follow live writes, including
        // during a pause. Pinned preview uses authored fallback values.
        if (written || (dest.preview && contested)) {
          active = true;
          for (let i = 0; i < row.length; i++) {
            if (!(written & (1 << i)) && row[i] !== base[i]) {
              row[i] = base[i];
              dirty = true;
            }
          }
          if (dest.preview) written = (1 << row.length) - 1;
        }
        if (written !== slot.written) {
          slot.written = written;
          layoutChanged = true;
        }
      }
      if (!reuse) dest.rememberPose(before !== conflicts, blended, pausedRepeat);
      if (!active) {
        if (this.overlays.delete(node)) {
          node.setPositionPreview();
          changed = true;
        }
        dest.overlay = undefined;
        continue;
      }
      // Consumers compare previous membership when releasing a channel. Keep
      // the old masks intact until they receive the replacement overlay.
      if (!dest.overlay || layoutChanged) {
        const components = dest.createComponents();
        let materialMasks: PositionPreview['materialMasks'];
        for (const slot of dest.slots) {
          if (!slot.written || slot === dest.translate || slot === dest.rotate || slot === dest.scale) continue;
          components[slot.property] = slot.row;
          if (slot.materialKey) (materialMasks ??= {})[slot.materialKey] = slot.written;
        }
        dest.overlay = {
          position: (dest.translate?.written ? dest.translate.row : dest.position) as Position,
          positionMask: dest.translate?.written ?? 0, rotationMask: dest.rotate?.written ?? 0,
          scaleMask: dest.scale?.written ?? 0, colorMask: dest.color?.written ?? 0,
          rotation: dest.rotate?.written ? dest.rotate.row as Position : undefined,
          scale: dest.scale?.written ? dest.scale.row as Position : undefined,
          components, materialMasks, pinnedMaterials: dest.preview, beginDrag: ignoreDrag,
        };
        dirty = true;
      }
      if (dirty || node.positionPreview !== dest.overlay) {
        this.overlays.set(node, dest.overlay);
        node.setPositionPreview(dest.overlay);
        changed = true;
      }
    }
    // Simulation can update a reused row before the display pass samples
    // the same tick. Publish that change once, even while paused.
    this.pendingPoseChange = intermediate && changed;
    if (intermediate) return;
    if (changed || this.displayedTime !== time) this.notify();
    this.displayedTime = time;
    runInAction(() => {
      this.warning = conflicts ? conflicts + ' conflicting channels left unanimated'
        : this.bindingWarning;
    });
  }

  private sceneEnd(time: number) {
    let end: number | undefined;
    for (const source of this.sources.values()) {
      // After seeking backwards, the last recorded command may still be ahead.
      const event = source.events[source.events.length - 1];
      if (event.start > time) return Infinity;
      if (event.clipId === null) continue;
      if (!event.playing) return Infinity;
      const clip = source.clips.get(event.clipId);
      if (!clip) continue;
      const elapsed = event.offset + (time - event.start) * event.speed;
      const duration = event.timeline?.endTime(elapsed) ?? (clip.loop ? Infinity : clip.duration);
      if (duration === Infinity) return Infinity;
      end = Math.max(end ?? 0, event.start + Math.max(0, duration - event.offset) / event.speed);
    }
    return end;
  }

  async frame(now: number, scene: SceneGraph, update: (ms: number, delta: number) => void | Promise<void>) {
    const solo = this.solo;
    // Preserve a stable snapshot across async simulation steps. Order matters
    // because the emitter index determines its replay seed.
    const emitters = sameEmitters(scene.particleSystems, this.emitters)
      ? this.emitters : [...scene.particleSystems];
    if (!solo && this.playing && !this.catchingUp) {
      const from = this.time;
      const elapsed = Math.max(0, now - (this.previous ?? now)) / 1000;
      const target = from + elapsed * this.rate;
      const end = this.sceneEnd(target);
      const next = end === undefined || emitters.some(ps => ps.needsPlayback)
        ? target : Math.max(from, Math.min(target, end));
      runInAction(() => { this.time = next; });
      for (const [player, source] of this.sources) {
        const events = source.events;
        if (events.length > 1) player.runtime.restoreSpeed(events[eventIndex(events, next)].speed);
        this.deliver(player, source, from, this.time, this.initial);
      }
      this.initial = false;
    }
    this.previous = now;
    const time = solo?.time ?? this.time;
    if (this.emitters !== emitters) {
      this.emitters = emitters;
      this.simulation.invalidate();
    }
    const ready = !emitters.length || await this.simulation.advance(time, () => {
      emitters.forEach((ps, i) => ps.resetSimulation(seededRandom(i + 1)));
    }, async (seconds, delta) => {
      this.apply(seconds, true);
      scene.updateTransforms();
      await update(seconds * 1000, delta);
    });
    if (!this.active && !this.solo) return;
    runInAction(() => { this.catchingUp = !ready; });
    if (this.solo) {
      this.release();
      for (const entry of this.solo.overlays) entry.node.setPositionPreview(entry.preview);
    } else {
      this.apply(this.time);
      if (ready && this.playing && !solo && time === this.time && !emitters.some(ps => ps.needsPlayback)) {
        const end = this.sceneEnd(time);
        if (end !== undefined && time >= end) {
          this.finished = true;
          this.pause();
        }
      }
    }
    scene.updateTransforms();
  }
}
