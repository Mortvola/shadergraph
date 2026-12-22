import React, { useContext, useEffect, useRef, useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown, ChevronDown, ChevronRight, Circle, Copy, Eye, EyeOff, ClipboardPaste, Maximize,
  Diamond, Film, Redo2, Undo2, Magnet, Minus, Pause, Play, Plus,
  Repeat, SkipBack, Square, StepBack, StepForward, Trash2, X } from 'lucide-react';
import { computed } from 'mobx';
import { descendants, referenceLabels, SceneReferenceIndex, type ReferenceStatus } from '../Scene/SceneObjectReference';
import { pinnedParticleValues, readProperties } from '../Animation/Bindings';
import { degToRad, radToDeg } from '../Renderer/Math';
import { observer } from 'mobx-react-lite';
import AnimationPlayer, { type Position, type PositionPreview } from '../Animation/AnimationPlayer';
import { ComponentType } from '../Renderer/Types';
import type { ParticleSystemPropsInterface } from '../Renderer/ParticleSystem/ParticleSystemPropsInterface';
import type SceneNode from '../Scene/Types/SceneNode';
import { PanelTitle } from '../Widgets/PanelTitle';
import NumberInput from '../Inspector/NumberInput';
import type Project from '../Project/Types/Project';
import {
  axes as channels, addressKey, createClip, constrainValue, properties, rebindTrack, removeTrack, rootPosition,
  targetKey, propertySpec, bind, constrain, insertKey, keyTime, moveSelection, copyTracks, pasteTracks, deleteSelection,
  applyPreset, setTangents, editSelection, selectedTracks, recordTake, type Take,
  type CopiedTrack, type Key, type TangentMode, type Side, type Preset,
  type Clip, type Curve, type Property, type Target,
} from '../Animation/Clip';
import { compilePreview } from '../Animation/TrackBindings';
import { compileSequence, crossings, dispatchCrossing } from '../Animation/Sequence';
import { SequenceTools, label, cueStyle, replaceCue } from './SequenceEditor';
import type { Cue } from '../Animation/Clip';
import { fieldId, type MaterialKey } from '../Animation/Material';
import { shaderManager } from '../Renderer/shaders/ShaderManager';
import * as transport from '../Animation/Transport';
import CurveGraph, { colors, frameValues, type Bounds } from './CurveGraph';
import PlayerSettings from './PlayerSettings';
import type Playback from '../Animation/Playback';
import { sheetRows } from './DopeSheet';
import ClipTiming from './ClipTiming';
import s from './AnimationDock.module.scss';

function displaySpec(property: Property) {
  const spec = propertySpec(property);
  if (!property.startsWith('material:')) return spec;
  const [, , shaderId, , id] = property.split(':');
  const fields = shaderManager.shaders.get(Number(shaderId))?.descriptor.properties;
  const label = fields?.find(field => fieldId(field) === id)?.name ?? id;
  return { ...spec, label: 'Material · ' + label };
}

function channelNames(property: Property) {
  return channels.slice(0, propertySpec(property).labels.length);
}
function propertyLabel(property: Property) {
  const { label, component } = displaySpec(property);
  if (component === 'Transform' || displaySpec(property).discrete) return label;
  return (component === 'ParticleSystem' ? 'Particles' : component) + ' · ' + label;
}
const round = (value: number) => Number(value.toFixed(3));
function idsAt(clip: Clip, target: Target, axis: number, time: number) {
  const track = clip.tracks.find(t => targetKey(t.target) === targetKey(target));
  return new Set(channels.flatMap((channel, i) => axis < 0 || axis === i
    ? track?.channels[channel]?.filter(key => key.time === time).map(key => key.id) ?? [] : []));
}

type Controls = {
  readOnly?: boolean,
  property: Property,
  values: number[], curves: Curve[], time: number, frame: number,
  edit: (axis: number, value: number) => void,
  insert: (axis: number) => void,
  beginEdit: () => void,
  endEdit: () => void,
};
const Preview = React.createContext<Partial<Record<Property, Controls>> | null>(null);
export const AnimationPreviewActive = React.createContext(false);
const PlayerPanel = React.createContext<React.ReactNode>(null);

export function PlayerInspector() {
  return <>{useContext(PlayerPanel)}</>;
}

export function useTransformPreview() {
  return useContext(Preview);
}

function KeyButton({ axis, controls }: { axis: number, controls: Controls }) {
  const tracks = controls.curves.filter((_, i) => axis === -1 || axis === i);
  const keyed = tracks.filter(curve => curve.some(key => key.time === controls.time)).length;
  const { label, labels } = displaySpec(controls.property);
  const title = 'Key preview ' + label.toLowerCase() + ' '
    + (labels[axis] ?? labels.join('')) + ' at frame ' + controls.frame;
  return <button type="button" title={title} aria-label={title} onClick={() => controls.insert(axis)}
    style={{ color: keyed || tracks.some(t => t.length) ? '#155ea8' : '#747b82' }}>
    <Diamond size={13} fill={keyed === tracks.length ? 'currentColor' : keyed ? '#9bc6ec' : 'none'} />
  </button>;
}

function Value({ axis, controls }: { axis: number, controls: Controls }) {
  const { label, labels, discrete } = displaySpec(controls.property);
  const name = 'Preview ' + label.toLowerCase() + (labels.length > 1 ? ' ' + labels[axis] : '');
  if (discrete) return <input aria-label={name} type="checkbox" disabled={controls.readOnly}
    checked={!!controls.values[axis]}
    onChange={e => controls.edit(axis, Number(e.target.checked))} />;
  return <NumberInput ariaLabel={name} readOnly={controls.readOnly}
    value={round(controls.values[axis])}
    onFocus={controls.beginEdit} onChange={value => controls.edit(axis, value)} onEditEnd={controls.endEdit} />;
}

export function TransformKeyButton({ controls }: { controls: Controls }) {
  if (controls.readOnly) return <span />;
  return <span className={s.inspectorKey}><KeyButton controls={controls} axis={-1} /></span>;
}

export function ComponentFields({ component }: { component: ComponentType }) {
  const preview = useContext(Preview);
  if (!preview) return null;
  return <div className={s.componentFields}>
    {(Object.keys(preview) as Property[]).map(property => {
      const controls = preview[property];
      const { label, labels } = displaySpec(property);
      if (!controls || displaySpec(property).component !== component) return null;
      return <React.Fragment key={property}>
        <span className={property.startsWith('material:') ? s.materialLabel : undefined}>{label}</span>
        <div>{labels.map((axis, i) => <label key={axis}>
          {labels.length > 1 && <b style={{ color: colors[i] }}>{axis}</b>}
          <Value controls={controls} axis={i} />
        </label>)}</div>
        <TransformKeyButton controls={controls} />
      </React.Fragment>;
    })}
    {component === ComponentType.ParticleSystem && <small>Speed, lifetime and gravity require constant values.</small>}
  </div>;
}

// Read effective local transforms and respect the same per-channel masks as
// the renderer. Light intensity has its own row, so keep color unscaled.
function sceneChannel(node: SceneNode, pose: PositionPreview, property: Property, axis: number,
  fallback?: number) {
  const sampled = pose.components?.[property]?.[axis];
  switch (property) {
    case 'translate': return node.renderNode.translate[axis];
    case 'rotate': return radToDeg(node.renderNode.angles[axis]);
    case 'scale': return node.renderNode.scale[axis];
    case 'enabled': return Number(node.renderNode.enabled);
    case 'color':
      if (sampled !== undefined && ((pose.colorMask ?? 7) & (1 << axis))) return sampled;
      return node.lightRuntime?.color[axis];
    case 'exposureEV': case 'whiteBalanceK': case 'tint':
      return sampled ?? node.cameraRuntime?.[property];
    case 'luminousFlux': case 'illuminance': case 'sourceRadius': case 'temperatureK':
    case 'constant': case 'linear': case 'quadratic': case 'spotRange': case 'spotOuterAngle':
      return sampled ?? node.lightRuntime?.[property];
    case 'spotInnerAngle': {
      const light = node.lightRuntime;
      if (!light) return;
      return Math.min(pose.components?.spotOuterAngle?.[0] ?? light.spotOuterAngle, sampled ?? light.spotInnerAngle);
    }
    case 'emissionRate': return sampled ?? node.particleRuntime?.emissionRate;
    case 'startSpeed': case 'lifetime': case 'gravityModifier': {
      const particles = node.sceneObject.components.ParticleSystem as ParticleSystemPropsInterface | undefined;
      return sampled ?? particles?.emissions.runtime.animationConstant(property);
    }
    default:
      if (property.startsWith('material:')) {
        const key = property as MaterialKey;
        if (sampled === undefined || !((pose.materialMasks?.[key] ?? 15) & (1 << axis))) {
          return node.materialChannels(key)?.[axis] ?? fallback;
        }
      }
      return sampled ?? fallback;
  }
}

// Keep the scene Inspector read-only on animated nodes. Only the pinned
// clip authoring context may send edits to the clip document.
const SceneValues = observer(function SceneValues({ playback, node, children }: {
  playback?: Playback, node?: SceneNode | null, children: React.ReactNode,
}) {
  const editing = useContext(Preview);
  const pose = !editing && node && playback?.active ? playback.pose(node) : undefined;
  const fields: Partial<Record<Property, Controls>> = {};
  const [, refresh] = useState(0);
  let changed: (() => boolean) | undefined;
  if (pose && node) {
    const values = readProperties(node.sceneObject.components, node.animatedMaterials);
    const keys = Object.keys(values) as Property[];
    // Distributions can switch between constants and curves at runtime.
    if (node.particleRuntime) {
      for (const key of ['startSpeed', 'lifetime', 'gravityModifier'] as const) {
        if (!values[key]) keys.push(key);
      }
    }
    const read = (key: Property, axis: number) => sceneChannel(node, pose, key, axis, values[key]?.[axis]);
    for (const property of keys) {
      const first = read(property, 0);
      if (first === undefined) continue;
      const row = [first];
      for (let i = 1; i < (values[property]?.length ?? 1); i++) row.push(read(property, i)!);
      fields[property] = {
        property, readOnly: true, values: row,
        curves: [], time: 0, frame: 0, edit() {}, insert() {}, beginEdit() {}, endEdit() {},
      };
    }
    // Script writes intentionally bypass MobX. Only a mounted, paused scene
    // Inspector needs a check between pose publications. Reuse the displayed
    // rows so an unchanged frame allocates no snapshots or React updates.
    if (!playback?.playing) changed = () => {
      for (const key of keys) {
        const row = fields[key]?.values;
        for (let i = 0; i < (row?.length ?? 1); i++) {
          if (!Object.is(read(key, i), row?.[i])) return true;
        }
      }
      return false;
    };
  }
  useEffect(() => {
    if (!changed) return;
    const check = () => {
      if (changed()) refresh(n => n + 1);
      else frame = requestAnimationFrame(check);
    };
    let frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [changed]);
  return <Preview.Provider value={pose ? fields : editing}>{children}</Preview.Provider>;
});

type Props = {
  onPreviewChange?: (active: boolean) => void;
  playback?: Playback;
  project: Project;
  open: boolean;
  show: () => void;
  close: () => void;
  node?: SceneNode | null;
  viewport: React.ReactNode;
  children: React.ReactNode;
};
type Drag = { kind: 'seek' } | { kind: 'pan', left: number, x: number, y: number, bounds: Bounds }
  | { kind: 'cue', cue: Cue, clip: Clip, x: number }
  | { kind: 'key', cycle?: () => void, autoFrame: boolean,
      ids: Set<string>, time: number, clip: Clip, x: number, y: number }
  | { kind: 'handle', autoFrame: boolean, key: Key, side: Side, clip: Clip };

function owner(selected: SceneNode | null | undefined, previewing?: AnimationPlayer) {
  let nearest: SceneNode | undefined;
  for (let current = selected; current; current = current.parent) {
    const player = current.sceneObject.components[ComponentType.AnimationPlayer];
    if (player instanceof AnimationPlayer) {
      if (player === previewing) return current;
      nearest ??= current;
    }
  }
  return nearest;
}

const AnimationDock = observer(function AnimationDock({
  playback, project, open, show, close, node: selected, viewport, children, onPreviewChange,
}: Props) {
  const [previewing, setPreviewing] = useState<AnimationPlayer>();
  const node = owner(selected, previewing);
  const components = node?.sceneObject.components;
  const transform = components?.[ComponentType.Transform];
  const component = components?.[ComponentType.AnimationPlayer];
  const player = component instanceof AnimationPlayer && transform ? component : undefined;
  const bound = open && player !== undefined && player === previewing;
  const { placements, placementIndex } = React.useMemo(() => computed(() => {
    const entries = open && node ? descendants(node) : [];
    const index = new SceneReferenceIndex(entries);
    const counts = new Map<string, number>();
    for (const { label } of entries) counts.set(label, (counts.get(label) ?? 0) + 1);
    const placements = entries.flatMap(({ node, address, label }) => {
      const key = addressKey(address);
      if (!index.lookup(key)) return [];
      return [{ node, address, label: counts.get(label) === 1 ? label : label + ' ' + key }];
    });
    return { placements, placementIndex: index };
  }), [node, open]).get();
  const bindings = React.useMemo(() => computed(() => placements.flatMap(placement => {
    const { node } = placement;
    const authored = readProperties(node.sceneObject.components, node.animatedMaterials);
    return authored.translate ? [{ ...placement, authored }] : [];
  })), [placements]).get();
  const byAddress = React.useMemo(() => new Map(bindings.map(b => [addressKey(b.address), b])), [bindings]);

  const library = project.clips;
  const clips = library.documents;
  const [activeId, setActiveId] = useState(-1);
  const doc = library.find(activeId) ?? clips[0];
  const { clip } = doc;
  const [sequencing, setSequencing] = useState(false);
  const [cueId, setCueId] = useState('');
  const [lastEvent, setLastEvent] = useState('');
  const cues = clip.sequence ?? [];
  const selectedCue = cues.find(cue => cue.id === cueId);
  const tree = React.useMemo(() => computed(() =>
    compileSequence(doc.id, doc.clip, id => library.find(id)?.clip)), [doc, library]).get();
  function chooseCue(cue: Cue) {
    setCueId(cue.id);
    seek(cue.time);
  }
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const instance = !!node && (!node.sceneObject.isTopLevel || !!node.modifierNode);
  const canEditPlayer = !!node && !node.scene.sceneHistoryPending && (!instance || !!node.getTopLevelModifierNode());
  const createRequest = useRef(0);
  const { duration, frameRate: fps, loop } = clip;
  const end = duration * fps;
  const [active, setActive] = useState<Target>(rootPosition);
  const index = React.useMemo(() => new Map(clip.tracks.map(t => [targetKey(t.target), t])), [clip]);
  const activeTrack = index.get(targetKey(active));
  const definition = displaySpec(active.property);
  const tracks = React.useMemo(() => channelNames(active.property).map(axis => activeTrack?.channels[axis] ?? []),
    [activeTrack, active.property]);

  const [view, setView] = useState<Bounds>();
  const [curves, setCurves] = useState(false);
  const [hidden, setHidden] = useState(new Set<number>());
  const [solo, setSolo] = useState<number>();
  const [focus, setFocus] = useState<number>();
  const isHidden = React.useCallback((axis: number) => solo === undefined ? hidden.has(axis) : solo !== axis,
    [solo, hidden]);
  const visible = React.useMemo(() => curves
    ? tracks.map((track, i) => isHidden(i) ? [] : track)
    : tracks, [tracks, curves, isHidden]);
  const autoBounds = React.useMemo(() => frameValues(visible), [visible]);
  const bounds = view ?? autoBounds;
  const [plotHeight, setPlotHeight] = useState(150);
  const units = (bounds.high - bounds.low) / (plotHeight - 56);
  const y = (value: number) => 42 + (bounds.high - value) / units;
  React.useLayoutEffect(() => {
    setView(undefined);
    setHidden(new Set());
    setSolo(undefined);
    setFocus(undefined);
  }, [doc, targetKey(active)]);
  const [clock, setClock] = useState(transport.stopped);
  const { playing, time } = clock;
  const at = keyTime(clip, time);
  const frame = playing ? Math.floor(time * fps) : round(time * fps);
  const [height, setHeight] = useState(285);
  const [autoKey, setAutoKey] = useState(false);
  const [recording, setRecording] = useState(false);
  const previewActive = bound || recording;
  React.useLayoutEffect(() => { onPreviewChange?.(previewActive); }, [previewActive, onPreviewChange]);
  const [rate, setRate] = useState(0);
  const [reduce, setReduce] = useState(true);
  const take = useRef<Omit<Take, 'time'> & { document: typeof doc, started: number }>();
  const [snap, setSnap] = useState(true);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const sheet = !curves && !sequencing;
  const rows = React.useMemo(() => sheet ? sheetRows(clip, active, collapsed) : [], [sheet, clip, active, collapsed]);
  function toggleRow(id: string) {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  }
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(600);
  const [draft, setDraft] = useState<Record<string, (number | undefined)[]>>({});
  const [rawSelection, select] = useState(new Set<string>());
  const selection = React.useMemo(() => {
    if (!curves) return rawSelection;
    return new Set(visible.flat().filter(key => rawSelection.has(key.id)).map(key => key.id));
  }, [rawSelection, curves, visible]);

  function showChannels(mask: Set<number>, isolated?: number, highlight?: number) {
    select(new Set());
    setHidden(mask);
    setSolo(isolated);
    setFocus(highlight);
    setView(undefined);
  }

  function focusCurve(axis: number) {
    if (isHidden(axis)) {
      const mask = new Set(hidden);
      mask.delete(axis);
      showChannels(mask, undefined, axis);
    } else {
      select(new Set());
      setFocus(focus === axis ? undefined : axis);
    }
  }
  const [clipboard, setClipboard] = useState<CopiedTrack[]>([]);
  const selectedProperties = React.useMemo(() => selectedTracks(clip, selection), [clip, selection]);
  const selectedCurves = selectedProperties.flatMap(track => Object.values(track.channels));
  const chosen = selectedCurves.flat().filter(key => selection.has(key.id));
  const discrete = selectedProperties.some(track => propertySpec(track.target.property).discrete);
  const drag = useRef<Drag>();
  const body = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const scroll = sheet ? body : viewportRef;
  const scale = (Math.max(140, width) * zoom - 36) / duration;
  const x = (seconds: number) => 18 + seconds * scale;
  const quantize = (seconds: number) => keyTime(clip, snap ? Math.round(seconds * fps) / fps : seconds);
  function recordingTime(session: NonNullable<typeof take.current>) {
    return Math.min(session.document.clip.duration, session.start + (performance.now() - session.started) / 1000);
  }

  function finishTake(cancel = false) {
    const current = take.current;
    if (!current) return;
    take.current = undefined;
    const stopTime = cancel ? current.start : recordingTime(current);
    if (!cancel) {
      current.document.change(recordTake(current.document.clip, { ...current, time: stopTime }));
    }
    setRecording(false);
    setDraft({});
    setClock(transport.seek(current.document.clip, stopTime));
  }

  function pause() {
    if (take.current) return finishTake();
    setClock(current => current.playing && snap
      ? transport.seek(clip, quantize(current.time)) : transport.pause(current));
  }

  // Selection changes release the previous player before the next paint.
  React.useLayoutEffect(() => {
    stop();
    setActive(doc.clip.tracks[0]?.target ?? rootPosition);
    setActiveId(player?.previewClipId ?? player?.autoplay.get() ?? -1);
    setCreateError('');
  }, [node, player, transform, node?.scene.root, library]);

  React.useLayoutEffect(() => {
    if (library.request) {
      stop();
      setActiveId(library.request.id);
      show();
    }
  }, [library.request]);

  React.useLayoutEffect(() => {
    stop();
    setActive(doc.clip.tracks[0]?.target ?? rootPosition);
    setCollapsed(new Set(doc.clip.tracks.length > 1 ? doc.clip.tracks.map(t => targetKey(t.target)) : []));
    return () => { finishTake(); doc.finish(); };
  }, [doc]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (library.dirty || take.current?.edits.length) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [library]);

  React.useLayoutEffect(() => {
    if (!open) {
      stop();
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width);
      setPlotHeight(Math.max(145, entry.contentRect.height));
    });
    observer.observe(viewportRef.current!);
    return () => observer.disconnect();
  }, [open]);

  React.useLayoutEffect(() => {
    if (body.current) {
      body.current.scrollTop = 0;
      body.current.scrollLeft = 0;
    }
    if (viewportRef.current) viewportRef.current.scrollLeft = 0;
  }, [sheet, doc]);

  React.useLayoutEffect(() => {
    if (!sheet || !open || drag.current) return;
    const panel = body.current;
    const row = panel?.querySelector<HTMLElement>('[data-active-track]');
    if (!panel || !row) return;
    const top = row.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    if (top < 28 || top + 28 > panel.clientHeight) panel.scrollTop += top - 56;
  }, [sheet, open, doc, targetKey(active)]);

  // Follow the playhead on transport changes without fighting manual panning.
  const playheadX = x(time);
  React.useLayoutEffect(() => {
    const view = scroll.current;
    if (!view || drag.current) return;
    if (playheadX < view.scrollLeft + 12 || playheadX > view.scrollLeft + width - 12) {
      view.scrollLeft = playheadX - width / 2;
    }
  }, [playheadX, width, open, sheet]);

  const origin = useRef(transport.stopped);
  const previewTree = useRef(tree);
  React.useLayoutEffect(() => { previewTree.current = tree; }, [tree]);
  useEffect(() => {
    if (!playing || !open) return;
    const session = take.current;
    const source = session ? { ...clip, loop: false } : clip;
    const start = session?.started ?? performance.now();
    let previous = origin.current.time === 0 ? -1 : origin.current.time;
    let request: number;
    function tick(now: number) {
      const elapsed = Math.max(0, (now - start) / 1000);
      if (session !== take.current) return;
      const next = transport.advance(source, origin.current, elapsed);
      const until = origin.current.time + elapsed;
      for (const hit of crossings(previewTree.current.root, previous, until, session ? duration : Infinity)) {
        setLastEvent(hit.cue.name);
        dispatchCrossing(hit, player, true);
      }
      previous = until;
      setClock(next);
      if (next.playing) request = requestAnimationFrame(tick);
      else if (session) finishTake();
    }
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [playing, open, clip, recording]);

  function preview() {
    if (player && !bound) {
      node?.scene.finishPropertyEdits();
      setPreviewing(player);
    }
  }

  function startTake() {
    if (drag.current || take.current) return;
    playback?.root.scene.lightingPreview?.exit();
    doc.finish();
    preview();
    origin.current = transport.play(clip, clock);
    const start = origin.current.time;
    take.current = {
      document: doc, started: performance.now(), start, fps: rate || fps, reduce, edits: [],
    };
    setRecording(true);
    setDraft({});
    select(new Set());
    setClock(origin.current);
  }

  function stop() {
    finishTake();
    createRequest.current++;
    setCreating(false);
    doc.finish();
    drag.current = undefined;
    setPreviewing(undefined);
    setLastEvent('');
    setClock(transport.stopped);
    setDraft({});
    select(new Set());
    setAutoKey(false);
  }

  function choose(next: number) {
    stop();
    setActiveId(next);
    if (player) player.previewClipId = next;
  }

  function seek(seconds: number) {
    finishTake();
    preview();
    setDraft({});
    select(new Set());
    setClock(transport.seek(clip, seconds));
  }

  function play() {
    if (playing) return pause();
    preview();
    origin.current = transport.play(clip, clock);
    setDraft({});
    select(new Set());
    setClock(origin.current);
  }

  function change(next: Clip) {
    doc.change(next);
  }

  function focusTrack(target: Target) {
    if (collapsed.has(addressKey(target))) toggleRow(addressKey(target));
    setActive(target);
    select(new Set());
  }

  function remove() {
    if (!selection.size) return;
    change(editSelection(clip, selection, (next, target) => deleteSelection(next, target, selection)));
    select(new Set());
  }

  function copy() {
    if (selection.size) setClipboard(copyTracks(clip, selection));
  }

  function paste() {
    if (!clipboard.length) return;
    if (curves && clipboard.length > 1) return setCreateError('Use the Dope Sheet to paste multiple tracks.');
    if (curves && clipboard[0].entries.some(key => isHidden(channels.indexOf(key.axis)))) {
      return setCreateError('Show the copied channels before pasting.');
    }
    const result = pasteTracks(clip, active, clipboard, at);
    if (result.clip === clip) {
      return setCreateError('Check the property type, value range, key overlap and clip duration before pasting.');
    }
    setCreateError('');
    seek(at);
    change(result.clip);
    select(result.ids);
  }

  function zoomValues(factor: number) {
    const center = (bounds.high + bounds.low) / 2;
    const half = (bounds.high - bounds.low) * factor / 2;
    if (half > 1e-10 && Number.isFinite(half)) setView({ low: center - half, high: center + half });
  }

  function frameAll() {
    setZoom(1);
    setView(undefined);
    if (scroll.current) scroll.current.scrollLeft = 0;
  }

  const samplePreview = React.useMemo(() => compilePreview(tree), [tree]);
  const { sampled, conflicts } = samplePreview(playing ? time : at);
  const poses = new Map<string, number[]>();
  function pose(target: Target) {
    const id = targetKey(target);
    const cached = poses.get(id);
    if (cached) return cached;
    const authored = byAddress.get(addressKey(target))?.authored[target.property];
    const row = sampled.get(id);
    const spec = row?.spec ?? propertySpec(target.property);
    const values = spec.labels.map((_, i) => constrainValue(spec, draft[id]?.[i]
      ?? (row && (row.conflicts & (1 << i)) ? undefined : row?.values[i])
      ?? authored?.[i] ?? spec.base));
    poses.set(id, values);
    return values;
  }

  function capture(target: Target, axis: number, before: number, value: number) {
    const session = take.current;
    if (!session || !Number.isFinite(value)) return;
    session.edits.push({ target, axis: channels[axis], before, value, time: recordingTime(session) });
    const id = targetKey(target);
    setDraft(previous => {
      const row = [...(previous[id] ?? [])];
      row[axis] = value;
      return { ...previous, [id]: row };
    });
  }

  function controlsFor(target: Target): Controls {
    const id = targetKey(target);
    const { property } = target;
    const values = pose(target);
    const curves = channelNames(property).map(axis => index.get(id)?.channels[axis] ?? []);
    function insert(axis: number, value?: number) {
      if (take.current) {
        channelNames(property).forEach((channel, i) => {
          if (axis < 0 || axis === i) capture(target, i, values[i], value ?? values[i]);
        });
        return;
      }
      preview();
      const seconds = playing ? quantize(time) : at;
      setClock(transport.seek(clip, seconds));
      let next = clip;
      channelNames(property).forEach((channel, i) => {
        if (axis === -1 || axis === i) next = insertKey(next, channel, seconds, value ?? values[i], target);
      });
      change(next);
      setDraft({ ...draft, [id]: draft[id]?.map((v, i) => axis === -1 || axis === i ? undefined : v) ?? [] });
      setActive(target);
      if (collapsed.has(addressKey(target))) toggleRow(addressKey(target));
      select(idsAt(next, target, axis, seconds));
    }
    return {
      property, values: property === 'rotate' ? values.map(radToDeg) : values, curves, time: at, frame, insert,
      beginEdit() { if (!take.current) { pause(); doc.begin(); } },
      endEdit() { if (!take.current) doc.finish(); },
      edit(axis, displayed) {
        const value = property === 'rotate' ? degToRad(displayed) : constrain(property, displayed);
        if (take.current) return capture(target, axis, values[axis], value);
        if (autoKey || curves[axis].some(key => key.time === at)) insert(axis, value);
        else {
          preview();
          pause();
          focusTrack(target);
          const staged = [...(draft[id] ?? [])];
          staged[axis] = value;
          setDraft({ ...draft, [id]: staged });
        }
      },
    };
  }

  const controls = controlsFor(active);
  const inspected = bound && bindings.find(b => b.node === selected);
  const inspectorPreview = inspected ? Object.fromEntries((Object.keys(inspected.authored) as Property[])
    .map(property => [property, controlsFor(bind(inspected.address, property))])) : null;

  // Commit changed axes together on release. A canceled drag restores any
  // values that were already staged before the pointer went down.
  const previewSession = useRef(0);
  function beginDrag(target: Target): ReturnType<PositionPreview['beginDrag']> {
    const values = pose(target);
    const live = take.current;
    if (live) {
      const checkpoint = live.edits.length;
      let previous = values;
      return {
        move(position) {
          if (take.current !== live) return;
          position.forEach((value, i) => {
            if (value !== previous[i]) capture(target, i, previous[i], value);
          });
          previous = [...position];
        },
        finish(cancelled) {
          if (take.current !== live || !cancelled) return;
          live.edits.length = checkpoint;
          setDraft(draft);
        },
      };
    }
    pause();
    const id = targetKey(target);
    const session = previewSession.current;
    let last: Position | undefined;
    return {
      move(position) {
        if (session !== previewSession.current) return;
        last = position;
        setDraft({ ...draft, [id]: position.map((v, i) => v === values[i] ? draft[id]?.[i] : v) });
      },
      finish(cancelled) {
        if (session !== previewSession.current || !last) return;
        if (cancelled) return setDraft(draft);
        focusTrack(target);
        if (autoKey) {
          let next = clip;
          const seconds = playing ? quantize(time) : at;
          last.forEach((v, i) => {
            if (v !== values[i]) next = insertKey(next, channels[i], seconds, v, target);
          });
          change(next);
          setDraft({ ...draft, [id]: last.map((v, i) => v === values[i] ? draft[id]?.[i] : undefined) });
          select(idsAt(next, target, -1, seconds));
        }
      },
    };
  }

  React.useLayoutEffect(() => {
    if (bound) return () => {
      previewSession.current++;
      bindings.forEach(b => b.node.setPositionPreview());
    };
  }, [bound, bindings]);

  // Read authored values during the observer render so prefab override changes
  // are reflected on unkeyed axes, even while paused.
  const overlays = bound ? bindings.map(({ address, node, authored }) => {
    const target = { ...rootPosition, ...address };
    // The pinned pose already includes authored fallbacks and staged edits.
    // Use all its axes independently of any suspended scene playback.
    const components = pinnedParticleValues(node, authored);
    for (const property of Object.keys(authored) as Property[]) {
      if (!authored[property] || property === 'translate' || property === 'rotate' || property === 'scale') continue;
      const dest = bind(address, property);
      const id = targetKey(dest);
      if (sampled.has(id) || draft[id]?.some(v => v !== undefined)) components[property] = pose(dest);
    }
    return { node, preview: {
      pinnedMaterials: true,
      components: Object.keys(components).length ? components : undefined,
      position: pose(target) as Position,
      rotation: pose({ ...target, property: 'rotate' }) as Position,
      scale: pose({ ...target, property: 'scale' }) as Position,
      beginDrag: () => beginDrag(target),
    } };
  }) : [];
  React.useLayoutEffect(() => {
    if (bound && playback) return () => playback.pin(undefined);
  }, [bound, playback]);
  React.useLayoutEffect(() => {
    if (node && bound) playback?.pin({ node, clip, time, playing, seek, toggle: play, stop, overlays });
    overlays.forEach(entry => entry.node.setPositionPreview(entry.preview));
  });

  function pointer(event: React.PointerEvent<HTMLDivElement>) {
    const action = drag.current;
    if (!action) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (action.kind === 'pan') {
      scroll.current!.scrollLeft = action.left + action.x - event.clientX;
      const delta = (event.clientY - action.y) * units;
      if (curves) setView({ low: action.bounds.low + delta, high: action.bounds.high + delta });
    } else if (action.kind === 'seek') {
      seek(quantize((event.clientX - rect.left - 18) / scale));
    } else if (action.kind === 'cue') {
      const dx = event.clientX - action.x;
      const time = Math.abs(dx) < 3 ? action.cue.time : quantize(action.cue.time + dx / scale);
      change(time === action.cue.time ? action.clip : replaceCue(action.clip, { ...action.cue, time }));
      setClock(transport.seek(clip, time));
    } else if (action.kind === 'handle') {
      const { key, side } = action;
      const dx = event.clientX - rect.left - x(key.time);
      const dt = (side === 'incoming' ? Math.min(-1, dx) : Math.max(1, dx)) / scale;
      const slope = (y(key.value) + rect.top - event.clientY) * units / dt;
      change(setTangents(action.clip, active, new Set([key.id]), key.tangent?.mode ?? 'linked', { side, slope }));
    } else {
      const dx = event.clientX - action.x;
      const dy = event.clientY - action.y;
      if (Math.abs(dx) >= 3 || Math.abs(dy) >= 3) action.cycle = undefined;
      const seconds = Math.abs(dx) < 3 ? action.time : quantize(action.time + dx / scale);
      const valueDelta = curves && Math.abs(dy) >= 3 ? -dy * units : 0;
      const next = editSelection(action.clip, action.ids, (current, target) =>
        moveSelection(current, target, action.ids, seconds - action.time, valueDelta));
      change(next);
      setClock(transport.seek(clip, next === action.clip ? action.time : seconds));
    }
  }

  function finishDrag(cancel = false) {
    const action = drag.current;
    if (action?.kind === 'cue') {
      doc.finish(cancel);
      if (cancel) seek(action.cue.time);
    }
    if (action?.kind === 'key' || action?.kind === 'handle') {
      if (action.autoFrame) setView(undefined);
      doc.finish(cancel);
      if (!cancel && action.kind === 'key') action.cycle?.();
      if (cancel && action.kind === 'key') setClock(transport.seek(clip, action.time));
    }
    drag.current = undefined;
  }

  function startPointer(e: React.PointerEvent<HTMLDivElement>) {
    if (take.current || e.button > 1 || drag.current) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    const element = e.target as Element;
    const hit = element.closest<HTMLElement>('[data-cue]');
    const cue = hit && cues.find(item => item.id === hit.dataset.cue);
    if (cue) {
      chooseCue(cue);
      doc.begin();
      drag.current = { kind: 'cue', cue, clip, x: e.clientX };
      return;
    }
    const mark = element.closest<HTMLElement>('[data-time]');
    const handle = element.closest<SVGCircleElement>('[data-handle]');
    if (e.button === 1 || (e.shiftKey && !mark && !handle)) {
      drag.current = { kind: 'pan', left: scroll.current!.scrollLeft, x: e.clientX, y: e.clientY, bounds };
    } else if (handle) {
      const key = chosen.find(k => k.id === handle.dataset.id);
      if (!key) return;
      pause();
      setView(bounds);
      doc.begin();
      drag.current = { kind: 'handle', autoFrame: !view, key, side: handle.dataset.handle as Side, clip };
    } else if (mark) {
      // Hit-test the diamonds themselves so zoom and sub-frame keys work too.
      const stack = curves ? document.elementsFromPoint(e.clientX, e.clientY)
        .filter((item): item is HTMLElement => item instanceof HTMLElement
          && item.hasAttribute('data-time') && e.currentTarget.contains(item))
        .sort((a, b) => Number(a.dataset.axis) - Number(b.dataset.axis)
          || Number(a.dataset.time) - Number(b.dataset.time)) : [];
      const index = stack.findIndex(item => Number(item.dataset.axis) === focus
        && selection.has(item.dataset.keyId!));
      const next = stack[index + 1] ?? stack[0];
      const toggle = e.shiftKey || e.ctrlKey || e.metaKey;
      const pick = index < 0 ? mark : toggle ? next : stack[index];
      const axis = Number(pick.dataset.axis);
      const time = Number(pick.dataset.time);
      const row = rows[Number(pick.dataset.row)];
      const hits = row ? new Set(row.marks.get(time)!.map(key => key.id)) : idsAt(clip, active, axis, time);
      if (row) setActive(row.target);
      if (curves) setFocus(axis);
      // Defer cycling until release so dragging always moves the selected key.
      const cycle = index >= 0 && stack.length > 1 && !toggle ? () => {
        const axis = Number(next.dataset.axis);
        const time = Number(next.dataset.time);
        seek(time);
        setFocus(axis);
        select(idsAt(clip, active, axis, time));
      } : undefined;
      const included = [...hits].every(id => selection.has(id));
      const ids = new Set(toggle || included ? selection : []);
      for (const id of hits) {
        if (toggle && included) ids.delete(id);
        else ids.add(id);
      }
      seek(time);
      select(ids);
      if (toggle && included) return;
      if (curves) setView(bounds);
      doc.begin();
      drag.current = { kind: 'key', cycle, autoFrame: !view, ids, time, clip, x: e.clientX, y: e.clientY };
    } else if (element.hasAttribute('data-curve')) {
      focusCurve(Number(element.getAttribute('data-curve')));
    } else {
      setFocus(undefined);
      drag.current = { kind: 'seek' };
      pointer(e);
    }
  }


  const step = [1, 2, 5, 10, 15, 30].find(n => n * scale / fps >= 36) ?? Math.ceil(36 * fps / scale);
  const modes = new Set(chosen.map(key => key.interpolation));
  const tangentModes = new Set(chosen.map(key => key.tangent?.mode ?? 'auto'));
  const hasCubic = !discrete && selectedCurves.some(curve => curve.some((key, i) => selection.has(key.id)
    && (key.interpolation === 'cubic' || curve[i - 1]?.interpolation === 'cubic')));

  function tool(label: string, icon: React.ReactNode, click: () => void, active?: boolean, disabled = false) {
    return <button title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={click}>
      {icon}
    </button>;
  }

  async function create(copy: boolean) {
    const name = window.prompt(copy ? 'Save animation as a copy' : 'New animation clip',
      copy ? doc.name + ' Copy' : 'New clip')?.trim();
    if (!name) return;
    const request = ++createRequest.current;
    setCreating(true);
    setCreateError('');
    try {
      const snapshot = doc.clip;
      const entry = await project.createAnimation(name, copy ? snapshot : createClip());
      if (copy && doc.error && doc.clip === snapshot) void doc.recover(true);
      if (request !== createRequest.current || !entry.itemId) return;
      choose(entry.itemId);
    } catch (error) {
      if (request === createRequest.current) {
        setCreateError(error instanceof Error ? error.message : 'Could not create clip.');
      }
    } finally {
      if (request === createRequest.current) setCreating(false);
    }
  }

  function history(redo: boolean) {
    pause();
    select(new Set());
    setDraft({});
    doc.history(redo);
    setClock(transport.seek(doc.clip, time));
    setView(undefined);
    const restored = doc.clip.tracks.find(track => track.id === activeTrack?.id);
    setActive(restored?.target ?? doc.clip.tracks[0]?.target ?? rootPosition);
  }

  function selectClip(event: React.ChangeEvent<HTMLSelectElement>) {
    const id = Number(event.target.value);
    choose(id);
  }

  const available = React.useMemo(() => {
    const options = bindings.length ? bindings : [{
      address: { instancePath: [], nodeId: null }, label: 'Player', authored: undefined,
    }];
    return options.map(({ address, label, authored }) => ({
      label, address, targets: (authored ? Object.keys(authored) as Property[] : properties)
        .map(property => bind(address, property)).filter(target => !index.has(targetKey(target))),
    }));
  }, [bindings, index]);
  const canRebind = activeTrack && bindings.length &&
    available.some(group => group.targets.some(target => target.property === active.property));
  const staged = Object.values(draft).some(row => row.some(v => v !== undefined));
  // Diagnostics observe component availability and activation separately from
  // sampling. An inactive object stays bound so a track can enable it again.
  const diagnostics = React.useMemo(() => {
    const targets = clip.tracks.map(track => track.target);
    if (!activeTrack) targets.push(active);
    const checks = open && player ? targets.map(target => {
      const binding = byAddress.get(addressKey(target));
      const check = placementIndex.bind(target, () => !!binding?.authored[target.property]);
      return { target, check };
    }) : [];
    return computed(() => {
      const issues = new Map<Target, ReferenceStatus>();
      const counts = new Map<ReferenceStatus, number>();
      for (const { target, check } of checks) {
        const status = check.status;
        if (status === 'resolved') continue;
        issues.set(target, status);
        if (activeTrack || target !== active) counts.set(status, (counts.get(status) ?? 0) + 1);
      }
      const summary = [...counts].map(([status, count]) => referenceLabels[status] + ' (' + count + ')').join(' · ');
      return { issues, summary };
    });
  }, [clip, active, activeTrack, open, player, byAddress, placementIndex]).get();
  function issueLabel(target: Target) {
    const issue = diagnostics.issues.get(target);
    return issue ? referenceLabels[issue] + ' · ' : '';
  }
  const trackTargets = clip.tracks.map(t => t.target);
  if (!activeTrack) trackTargets.push(active);
  function nodeLabel(target: Target) {
    if (diagnostics.issues.get(target) === 'invalid') return 'Unknown object';
    return byAddress.get(addressKey(target))?.label ??
      (target.nodeId === null ? 'Player' : 'Node ' + [...target.instancePath, target.nodeId].join(' / '));
  }
  function trackLabel(target: Target) {
    return issueLabel(target) + nodeLabel(target)
      + ' · ' + propertyLabel(target.property);
  }
  function rowLabel(row: typeof rows[number]) {
    if (row.kind === 'node') return nodeLabel(row.target);
    if (row.kind === 'channel') return displaySpec(row.target.property).labels[row.axis];
    return issueLabel(row.target) + propertyLabel(row.target.property)
      + (row.target.property === 'rotate' ? ' °' : '');
  }
  function manageTrack(action: 'remove' | 'rebind', target?: Target) {
    if (action === 'rebind') {
      if (!target) return;
      const selected = byAddress.get(addressKey(target));
      if (!selected || !placementIndex.repair(selected.node, () => !!selected.authored[active.property])) return;
    }
    pause();
    setDraft({ ...draft, [targetKey(active)]: [] });
    if (action === 'remove') {
      const next = removeTrack(clip, active);
      change(next);
      focusTrack(next.tracks[0]?.target ?? rootPosition);
    } else if (target) {
      change(rebindTrack(clip, active, target));
      focusTrack(target);
    }
  }

  const clipOptions = clips.map(item => <option key={item.id} value={item.id}>
    {item.name}{item.temporary ? ' (sample)' : ''}
    {item.error ? ' ⚠' : ''}
  </option>);
  const inspector = selected !== node && bound ? 'Previewing parent animation. Stop to edit this player.' : player ? (
    <div className={s.player}>
      <label>Preview clip <select aria-label="Player clip" value={doc.id} onChange={selectClip}>
        {clipOptions}
      </select></label>
      <button type="button" onClick={() => { show(); play(); }}>{playing ? 'Pause' : 'Play'}</button>
      <button type="button" onClick={stop} disabled={!bound}>Stop</button>
      <button type="button" onClick={() => { show(); preview(); }}>Edit clip</button>
      <PlayerSettings key={node!.id} node={node!} player={player} instance={instance} editable={canEditPlayer}
        playback={playback} clipId={doc.id} assets={clips.filter(item => !item.temporary)} />
      {doc.temporary && <small>Sample edits are temporary</small>}
    </div>
  ) : 'A Transform is required.';

  return <PlayerPanel.Provider value={inspector}><Preview.Provider value={inspectorPreview}>
    <div className={s.workspace}>
      <div className={s.viewport}>{viewport}</div>
      {open && <section className={s.panel} aria-label="Animation editor" style={{ height }}
        onKeyDown={event => {
          if (recording) {
            if (event.key === 'Escape') finishTake(true);
            if (!(event.target as HTMLElement).closest('input')) event.stopPropagation();
            return;
          }
          if (drag.current && event.key !== 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
            event.stopPropagation();
            if (!(event.target as HTMLElement).closest('input')) {
              event.preventDefault();
              history(event.shiftKey);
            }
            return;
          }
          if ((event.target as HTMLElement).closest('input, select')) return;
          const command = event.metaKey || event.ctrlKey;
          const key = event.key.toLowerCase();
          if (key === 'escape') finishDrag(true);
          else if (sequencing) {
            if (!selectedCue || (key !== 'delete' && key !== 'backspace')) return;
            pause();
            change({ ...clip, sequence: cues.filter(c => c !== selectedCue) });
          }
          else if (command && key === 'c') copy();
          else if (command && key === 'v') paste();
          else if (command && key === 'a') {
            pause();
            const curvesToSelect = sheet ? clip.tracks.flatMap(track => Object.values(track.channels)) : visible;
            select(new Set(curvesToSelect.flat().map(key => key.id)));
          }
          else if (key === 'delete' || key === 'backspace') remove();
          else if (key === 'f' && !command) frameAll();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}>
        <div className={s.resize} title="Resize animation panel"
          onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={e => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              const bottom = e.currentTarget.parentElement!.getBoundingClientRect().bottom;
              setHeight(Math.max(180, bottom - e.clientY));
            }
          }} />
        <div className={s.tools}>
          <PanelTitle icon={Film} name="Animation" />
          <select aria-label="Animation clip" value={doc.id} onChange={selectClip}>
            {clipOptions}
          </select>
          {!recording && <>
          {tool('New clip', <Plus />, () => void create(false), undefined, creating || !project.projectItems)}
          {tool('Save as copy', <Copy />, () => void create(true), undefined, creating || !project.projectItems)}
          {tool('Undo animation edit', <Undo2 />, () => history(false), undefined, !doc.canUndo)}
          {tool('Redo animation edit', <Redo2 />, () => history(true), undefined, !doc.canRedo)}
          {player && tool('Preview on selected object', 'Preview', bound ? stop : preview, bound)}
          {tool('Auto-key preview values', <Circle fill="#c93942" color="#c93942" />, () => {
            if (!autoKey) preview();
            setAutoKey(!autoKey);
          }, autoKey)}</>}
          {!sequencing && <button className={s.record} aria-pressed={recording}
            title={recording ? 'Finish recording' : 'Record live edits from the playhead to the end'}
            onClick={() => recording ? finishTake() : startTake()}>
            {recording ? <Square fill="currentColor" /> : <Circle fill="currentColor" />}
            {recording ? 'Finish recording' : 'Record'}
          </button>}
          {recording ? <>
            <strong className={s.live} role="status">● Recording · {rate || fps} fps</strong>
            <output>{time.toFixed(2)} / {duration} s</output>
            <button onClick={() => finishTake(true)}>Discard take</button>
          </> : <>
          {tool('First frame', <SkipBack />, () => seek(0))}
          {tool('Previous frame', <StepBack />, () => seek(transport.stepFrame(clip, time, -1).time))}
          {tool(playing ? 'Pause' : 'Play', playing ? <Pause /> : <Play />, play)}
          {tool('Next frame', <StepForward />, () => seek(transport.stepFrame(clip, time, 1).time))}
          {tool('Stop', <Square />, stop)}
          {tool('Loop', <Repeat />, () => {
            pause();
            change({ ...clip, loop: !loop });
          }, loop)}
          <output>{frame} / {round(end)} f</output>
          {tool('Snap to frames', <Magnet />, () => { seek(Math.round(frame) / fps); setSnap(!snap); }, snap)}
          {tool('Edit events, markers and nested clips', 'Sequence' + (cues.length ? ' (' + cues.length + ')' : ''),
            () => { select(new Set()); setSequencing(!sequencing); }, sequencing)}
          {!sequencing && <>{tool('Copy selected keys', <Copy />, copy, undefined, !selection.size)}
          {tool('Paste keys at playhead', <ClipboardPaste />, paste, undefined, !clipboard.length)}
          {tool('Delete selected keys', <Trash2 />, remove, undefined, !selection.size)}</>}
          </>}
          {tool('Zoom out', <Minus />, () => setZoom(zoom / 2), undefined, zoom === 1)}
          {tool('Zoom in', <Plus />, () => setZoom(zoom * 2), undefined, zoom === 8)}
          {!sequencing && curves && tool('Zoom values out', 'Y−', () => zoomValues(2))}
          {!sequencing && curves && tool('Zoom values in', 'Y+', () => zoomValues(0.5))}
          {tool('Frame all keys (F)', <Maximize />, frameAll)}
          {tool('Close animation', <X />, close)}
        </div>
        <div ref={body} className={sheet ? s.body + ' ' + s.sheet : s.body}>
          {sequencing ? <div className={s.labels}>
            <div>Sequence</div>
            {!cues.length && <div>Add items below</div>}
            {cues.map(cue => <div key={cue.id}>
              <button className={s.cueLabel} aria-pressed={cue === selectedCue} onClick={() => chooseCue(cue)}>
                {cue.kind} · {label(cue, library)}
              </button>
            </div>)}
          </div> : <div className={s.labels}>
            <div>
              <select disabled={recording} aria-label="Animation track"
                title={trackLabel(activeTrack?.target ?? active)}
                value={targetKey(active)}
                onChange={e => focusTrack(trackTargets[e.target.selectedIndex])}>
                {trackTargets.map(t => <option key={targetKey(t)} value={targetKey(t)}>
                  {trackLabel(t)}{!index.has(targetKey(t)) && ' (unkeyed)'}
                </option>)}
              </select>
              {sheet && (collapsed.size
                ? tool('Expand all tracks', <ChevronsUpDown />, () => setCollapsed(new Set()))
                : tool('Collapse all channels', <ChevronsDownUp />,
                  () => setCollapsed(new Set(trackTargets.map(targetKey)))))}
              {tool('Remove track', <Minus />, () => manageTrack('remove'), undefined, recording || !activeTrack)}
            </div>
            {sheet ? rows.map(row => {
              const { id, target, axis, kind } = row;
              const selected = targetKey(target) === targetKey(active);
              const values = controlsFor(target);
              const name = rowLabel(row);
              return <div key={id} data-kind={kind} data-active-track={kind === 'property' && selected || undefined}
                className={selected && kind !== 'node' ? s.focused : undefined}>
                {kind !== 'channel' && <button aria-expanded={!collapsed.has(id)}
                  title={(collapsed.has(id) ? 'Expand ' : 'Collapse ') + name} onClick={() => toggleRow(id)}>
                  {collapsed.has(id) ? <ChevronRight /> : <ChevronDown />}
                </button>}
                <button className={s.rowName} style={{ color: colors[axis] }}
                  title={kind === 'node' ? name : trackLabel(target)}
                  onClick={() => kind === 'node' ? toggleRow(id) : focusTrack(target)}>
                  <span>{name}</span>
                </button>
                {kind === 'channel' && <Value axis={axis} controls={values} />}
                {kind !== 'node' && <KeyButton axis={axis} controls={values} />}
              </div>;
            }) : <>
              <div>
                <button title="Show all curves" onClick={() => showChannels(new Set())}>
                  <Eye />{definition.label}{active.property === 'rotate' && ' °'}
                </button>
                <KeyButton axis={-1} controls={controls} />
              </div>
              {tracks.map((_, axis) => <div key={axis} className={focus === axis ? s.focused : undefined}>
                  <button title={'Select ' + definition.labels[axis] + ' curve'} aria-pressed={focus === axis}
                    style={{ color: colors[axis] }} onClick={() => focusCurve(axis)}>{definition.labels[axis]}</button>
                  {tool((isHidden(axis) ? 'Show ' : 'Hide ') + definition.labels[axis] + ' curve',
                    isHidden(axis) ? <EyeOff /> : <Eye />, () => {
                      const mask = new Set(hidden);
                      if (mask.has(axis)) mask.delete(axis);
                      else mask.add(axis);
                      showChannels(mask);
                    }, undefined, solo !== undefined)}
                  {tool('Isolate ' + definition.labels[axis] + ' curve', 'S', () => {
                    const next = solo === axis ? undefined : axis;
                    showChannels(hidden, next, next);
                  }, solo === axis)}
                  <Value axis={axis} controls={controls} />
                  <KeyButton axis={axis} controls={controls} />
              </div>)}
            </>}
          </div>}
          <div className={s.scroll} ref={viewportRef}>
            <div className={s.timeline} style={{ width: x(duration) + 18 }} tabIndex={0}
              title="Shift-click keys to select several. Shift-drag empty space to pan. F frames all keys."
              onPointerDown={startPointer} onPointerMove={pointer}
              onPointerCancel={() => finishDrag(true)} onLostPointerCapture={() => finishDrag()}>
              {Array.from({ length: end / step + 1 }, (_, i) =>
                <span key={i} className={s.tick} style={{ left: x(i * step / fps) }}>{!sheet && i * step}</span>)}
              {sheet && <div className={s.ruler}>
                {Array.from({ length: end / step + 1 }, (_, i) =>
                  <span key={i} className={s.tick} style={{ left: x(i * step / fps) }}>{i * step}</span>)}
                <div className={s.head} style={{ left: playheadX }} />
              </div>}
              {sequencing ? cues.map((cue, i) => <button key={cue.id}
                {...cueStyle(cue, library, duration, x, i)} aria-pressed={cue === selectedCue}
                aria-label={cue.kind + ' ' + label(cue, library)}
                onClick={e => { if (!e.detail) chooseCue(cue); }}>
                {cue.kind === 'clip' ? label(cue, library) : ''}
              </button>) : sheet ? rows.map((row, i) =>
                <div className={s.lane} key={row.id} data-kind={row.kind}
                  data-current={row.kind === 'property' && targetKey(row.target) === targetKey(active)}>
                  {[...row.marks].map(([seconds, keys]) => {
                    const count = keys.filter(key => selection.has(key.id)).length;
                    const color = colors[row.axis] ?? '#354963';
                    return <span key={seconds} className={s.key}
                      title={rowLabel(row) + ' · Frame ' + round(seconds * fps) + ' · '
                        + keys.length + (keys.length === 1 ? ' key' : ' keys')}
                      data-time={seconds} data-row={i} data-axis={row.axis}
                      style={{ left: x(seconds), top: '50%', background: !count ? color : count === keys.length
                        ? '#ffb727' : 'linear-gradient(90deg, #ffb727 50%, ' + color + ' 50%)' }} />;
                  })}
                </div>) : <>
                <CurveGraph focus={focus} tracks={visible} duration={duration}
                  selection={selection} labels={definition.labels} height={plotHeight} x={x} y={y} />
                {visible.map((track, axis) => track.map(key =>
                  <span hidden={y(key.value) < 30 || y(key.value) > plotHeight}
                    key={key.id} className={s.key}
                    title={definition.labels[axis] + ' · Frame ' + round(key.time * fps)
                      + ' · Click again to cycle overlapping keys'}
                    data-time={key.time} data-axis={axis} data-key-id={key.id}
                    style={{ zIndex: focus === axis ? 1 : undefined, left: x(key.time), top: y(key.value),
                      background: selection.has(key.id) ? '#ffb727' : colors[axis] }} />))}
              </>}
              <div className={s.head} style={{ left: playheadX }} />
            </div>
          </div>
        </div>
        <footer>
          {recording ? <span>Edited channels are held until recording ends. Keys appear when you finish.</span>
            : sequencing ? <SequenceTools doc={doc} library={library} at={at} selected={selectedCue}
            choose={chooseCue} error={setCreateError} commit={next => { pause(); change(next); }} /> : <>
          <select aria-label="Add Property" value="" title="Key a property at the current frame"
            onChange={e => {
              const target = available.flatMap(group => group.targets).find(t => targetKey(t) === e.target.value);
              if (target) controlsFor(target).insert(-1);
            }}>
            <option disabled value="">Add Property</option>
            {available.map(({ label, address, targets }) => targets.length > 0 &&
              <optgroup key={addressKey(address)} label={label}>
                {targets.map(t => <option key={t.property} value={targetKey(t)}>{propertyLabel(t.property)}</option>)}
              </optgroup>)}
          </select>
          {!!canRebind && <select aria-label="Rebind track" value=""
            onChange={e => manageTrack('rebind', available.flatMap(group => group.targets)
              .find(t => targetKey(t) === e.target.value))}>
            <option disabled value="">Rebind to…</option>
            {available.map(({ label, address, targets }) => targets.filter(t => t.property === active.property)
              .map(t => <option key={addressKey(address)} value={targetKey(t)}>{label}</option>))}
          </select>}
          {tool('Dope Sheet', 'Dope Sheet', () => { select(selection); setCurves(false); }, !curves)}
          {tool('Curves', 'Curves', () => {
            select(new Set(visible.flat().filter(key => selection.has(key.id)).map(key => key.id)));
            setCurves(true);
          }, curves)}
          <select aria-label="Key interpolation" title="Interpolation from the selected key to the next"
            disabled={!selection.size || discrete} value={modes.size === 1 ? [...modes][0] : ''}
            onChange={e => {
              change(editSelection(clip, selection, (next, target) =>
                applyPreset(next, target, selection, e.target.value as Preset)));
              setView(undefined);
            }}>
            <option value="" disabled>{selection.size ? 'Mixed' : 'Select key'}</option>
            <option value="linear">Linear</option>
            <option value="step">Step</option>
            <option value="cubic">Cubic</option>
            <option value="ease-in">Ease in</option>
            <option value="ease-out">Ease out</option>
            <option value="ease-in-out">Ease in-out</option>
          </select>
          {hasCubic && <select aria-label="Tangent mode"
            value={tangentModes.size === 1 ? [...tangentModes][0] : ''}
            onChange={e => change(editSelection(clip, selection, (next, target) =>
              setTangents(next, target, selection, e.target.value as TangentMode)))}>
            <option value="" disabled>Mixed</option>
            <option value="auto">Automatic</option>
            <option value="linked">Linked</option>
            <option value="broken">Broken</option>
          </select>}
          </>}
          {lastEvent && <span role="status">Event · {lastEvent}</span>}
          {!!tree.missing && <span role="alert">Missing or circular nested clip</span>}
          {!!conflicts && <span role="status">{conflicts} conflicting channels held at authored values</span>}
          {!sequencing && !recording && <>
            <label>Record at <select aria-label="Recording frame rate" value={rate}
              onChange={e => setRate(Number(e.target.value))}>
              <option value={0}>Clip fps ({fps})</option>
              {[10, 15, 24, 30, 48, 60, 120].map(n => <option key={n} value={n}>{n} fps</option>)}
            </select></label>
            <label title="Remove redundant samples while preserving the recorded motion">
              <input type="checkbox" checked={reduce} onChange={e => setReduce(e.target.checked)} />Reduce keys
            </label>
          </>}
          {!recording && <ClipTiming clip={clip} error={setCreateError} commit={next => {
            setCreateError('');
            setClock(transport.seek(next, time));
            change(next);
          }} />}
          {chosen.length > 1 && <span>{chosen.length} selected</span>}
          {!recording && <strong>{autoKey ? 'Auto-key' : staged ? 'Unkeyed pose'
            : doc.temporary ? 'Sample' : doc.error ? 'Unsaved'
            : doc.dirty ? 'Saving…' : 'Shared clip · Saved'}</strong>}
          {diagnostics.summary && <span role="status">{diagnostics.summary}</span>}
          <span>{player ? (bound ? 'Previewing ' : 'Ready · ') + node?.sceneObject.name.get()
            : 'Select an object with Animation Player to preview in 3D'}</span>
        </footer>
        {(library.loadError || createError || doc.error) && <div role="alert" className={s.error}>
          {library.loadError && <>
            {library.loadError} <button onClick={() => void project.loadClips()}>Retry load</button>
          </>}
          {createError && <>{createError} <button onClick={() => setCreateError('')}>Dismiss</button></>}
          {doc.error && <>
            {doc.error}
            <button disabled={doc.saving} onClick={() => void doc.recover(false)}>Retry</button>
            <button disabled={doc.saving} onClick={() => {
              if (window.confirm('Discard local changes and reload the saved clip?')) {
                stop();
                void doc.recover(true);
              }
            }}>Reload</button>
            <button disabled={creating} onClick={() => void create(true)}>Save as copy</button>
          </>}
        </div>}
      </section>}
    </div>
    <AnimationPreviewActive.Provider value={previewActive}>
      <SceneValues playback={playback} node={selected}>{children}</SceneValues>
    </AnimationPreviewActive.Provider>
  </Preview.Provider></PlayerPanel.Provider>;
});

export default AnimationDock;
