import React, { useContext, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Circle, Copy, Diamond, Film, Redo2, Undo2, Magnet, Minus, Pause, Play, Plus,
  Repeat, SkipBack, Square, StepBack, StepForward, Trash2, X } from 'lucide-react';
import { observer } from 'mobx-react-lite';
import AnimationPlayer, { type Position, type PositionPreview } from '../Animation/AnimationPlayer';
import { ComponentType, type TransformPropsInterface } from '../Renderer/Types';
import type SceneNode from '../Scene/Types/SceneNode';
import { PanelTitle } from '../Widgets/PanelTitle';
import NumberInput from '../Inspector/NumberInput';
import type Project from '../Project/Types/Project';
import {
  axes as channels, createClip, evaluate, insertKey, keyTime, moveKeys, removeKeys, setInterpolation,
  type Clip, type Curve, type Interpolation,
} from '../Animation/Clip';
import * as transport from '../Animation/Transport';
import s from './AnimationDock.module.scss';

const axes = ['X', 'Y', 'Z'];
const colors = ['#be4140', '#208146', '#2769cc'];
const round = (value: number) => Number(value.toFixed(3));
const selectedAxes = (axis: number) => axis === -1 ? channels : [channels[axis]];

function curvePoints(curve: Curve, duration: number, x: (t: number) => number, y: (v: number) => number) {
  const points = [[0, curve[0].value]];
  curve.forEach((key, i) => {
    const previous = curve[i - 1];
    if (previous?.interpolation === 'step') points.push([key.time, previous.value]);
    points.push([key.time, key.value]);
  });
  points.push([duration, curve[curve.length - 1].value]);
  return points.map(([t, v]) => x(t) + ',' + y(v)).join(' ');
}

type Controls = {
  values: number[], curves: Curve[], time: number, frame: number,
  edit: (axis: number, value: number) => void,
  insert: (axis: number) => void,
  beginEdit: () => void,
  endEdit: () => void,
};
const Preview = React.createContext<Controls | null>(null);
const PlayerPanel = React.createContext<React.ReactNode>(null);

export function PlayerInspector() {
  return <>{useContext(PlayerPanel)}</>;
}

export function usePositionPreview() {
  return useContext(Preview);
}

function KeyButton({ axis, controls }: { axis: number, controls: Controls }) {
  const tracks = controls.curves.filter((_, i) => axis === -1 || axis === i);
  const keyed = tracks.filter(curve => curve.some(key => key.time === controls.time)).length;
  const title = 'Key preview position ' + (axes[axis] ?? 'XYZ') + ' at frame ' + controls.frame;
  return <button type="button" title={title} aria-label={title} onClick={() => controls.insert(axis)}
    style={{ color: keyed || tracks.some(t => t.length) ? '#155ea8' : '#747b82' }}>
    <Diamond size={13} fill={keyed === tracks.length ? 'currentColor' : keyed ? '#9bc6ec' : 'none'} />
  </button>;
}

function Value({ axis, controls }: { axis: number, controls: Controls }) {
  return <NumberInput ariaLabel={'Preview position ' + axes[axis]} value={round(controls.values[axis])}
    onFocus={controls.beginEdit} onChange={value => controls.edit(axis, value)} onEditEnd={controls.endEdit} />;
}

export function PositionKeyButton({ controls }: { controls: Controls }) {
  return <span className={s.inspectorKey}><KeyButton controls={controls} axis={-1} /></span>;
}

type Props = {
  project: Project;
  open: boolean;
  show: () => void;
  close: () => void;
  node?: SceneNode | null;
  viewport: React.ReactNode;
  children: React.ReactNode;
};
type Selection = { axis: number, time: number };
type Drag = { kind: 'seek' } | { kind: 'pan', left: number, x: number }
  | { kind: 'key', key: Selection, clip: Clip, x: number };

const AnimationDock = observer(function AnimationDock({ project, open, show, close, node, viewport, children }: Props) {
  const components = node?.sceneObject.components;
  const transform = components?.[ComponentType.Transform] as TransformPropsInterface | undefined;
  const component = components?.[ComponentType.AnimationPlayer];
  const player = component instanceof AnimationPlayer && transform ? component : undefined;
  const [previewing, setPreviewing] = useState<AnimationPlayer>();
  const bound = open && player !== undefined && player === previewing;
  const authored = player ? transform?.translate.get() : undefined;

  const library = project.clips;
  const clips = library.documents;
  const assignments = player?.settings.clips ?? [];
  const assigned = assignments[0]?.clipId;
  const [activeId, setActiveId] = useState(-1);
  const doc = library.find(activeId) ?? clips[0];
  const { clip } = doc;
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const canAssign = !!node?.sceneObject.isTopLevel && !node.modifierNode && !node.scene.sceneHistoryPending;
  const createRequest = useRef(0);
  const { duration, frameRate: fps, loop } = clip;
  const end = duration * fps;
  const tracks = React.useMemo(() => channels.map(axis => clip.tracks[0]?.channels[axis] ?? []), [clip]);
  const { all, low, high } = React.useMemo(() => {
    const keys = tracks.flat();
    return {
      all: [...new Set(keys.map(key => key.time))].sort((a, b) => a - b),
      low: Math.min(0, ...keys.map(key => key.value)),
      high: Math.max(1, ...keys.map(key => key.value)),
    };
  }, [tracks]);
  const [clock, setClock] = useState(transport.stopped);
  const { playing, time } = clock;
  const at = keyTime(clip, time);
  const frame = playing ? Math.floor(time * fps) : round(time * fps);
  const [height, setHeight] = useState(250);
  const [record, setRecord] = useState(false);
  const [snap, setSnap] = useState(true);
  const [expanded, setExpanded] = useState(true);
  const [curves, setCurves] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(600);
  const [draft, setDraft] = useState<(number | undefined)[]>([]);
  const [selection, select] = useState<Selection>();
  const drag = useRef<Drag>();
  const scroll = useRef<HTMLDivElement>(null);
  const pose = evaluate(clip, playing ? time : at);
  const values = channels.map((axis, i) => draft[i] ?? pose[axis] ?? authored?.[i] ?? 0) as Position;
  const scale = (Math.max(140, width) * zoom - 36) / duration;
  const x = (seconds: number) => 18 + seconds * scale;
  const quantize = (seconds: number) => keyTime(clip, snap ? Math.round(seconds * fps) / fps : seconds);
  const pause = () => setClock(current => current.playing && snap
    ? transport.seek(clip, quantize(current.time)) : transport.pause(current));

  // Selection changes release the previous player before the next paint.
  React.useLayoutEffect(() => {
    stop();
    setActiveId(player?.previewClipId ?? assigned ?? -1);
    setCreateError('');
  }, [node, player, transform, node?.scene.root, library, assigned]);

  React.useLayoutEffect(() => {
    if (library.request) {
      stop();
      setActiveId(library.request.id);
      show();
    }
  }, [library.request]);

  React.useLayoutEffect(() => {
    stop();
    return () => { doc.finish(); };
  }, [doc]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (library.dirty) {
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
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(scroll.current!);
    return () => observer.disconnect();
  }, [open]);

  // Follow the playhead on transport changes without fighting manual panning.
  const playheadX = x(time);
  React.useLayoutEffect(() => {
    const view = scroll.current;
    if (!view || drag.current) return;
    if (playheadX < view.scrollLeft + 12 || playheadX > view.scrollLeft + view.clientWidth - 12) {
      view.scrollLeft = playheadX - view.clientWidth / 2;
    }
  }, [playheadX, width, open]);

  const origin = useRef(transport.stopped);
  useEffect(() => {
    if (!playing || !open) return;
    const start = performance.now();
    let request: number;
    function tick(now: number) {
      const next = transport.advance(clip, origin.current, (now - start) / 1000);
      setClock(next);
      if (next.playing) request = requestAnimationFrame(tick);
    }
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [playing, open, clip]);

  function preview() {
    if (player && !bound) {
      node?.scene.finishPropertyEdits();
      setPreviewing(player);
    }
  }

  function stop() {
    createRequest.current++;
    setCreating(false);
    doc.finish();
    drag.current = undefined;
    setPreviewing(undefined);
    setClock(transport.stopped);
    setDraft([]);
    select(undefined);
    setRecord(false);
  }

  function choose(next: number) {
    stop();
    setActiveId(next);
    if (player) player.previewClipId = next;
  }

  function seek(seconds: number) {
    preview();
    setDraft([]);
    select(undefined);
    setClock(transport.seek(clip, seconds));
  }

  function play() {
    if (playing) return pause();
    preview();
    origin.current = transport.play(clip, clock);
    setDraft([]);
    select(undefined);
    setClock(origin.current);
  }

  function change(next: Clip) {
    doc.change(next);
  }

  function insert(axis: number, value?: number) {
    preview();
    const target = playing ? quantize(time) : at;
    setClock(transport.seek(clip, target));
    let next = clip;
    channels.forEach((channel, i) => {
      if (axis === -1 || axis === i) next = insertKey(next, channel, target, value ?? values[i]);
    });
    change(next);
    setDraft(draft.map((v, i) => axis === -1 || axis === i ? undefined : v));
    select({ axis, time: target });
  }

  function remove() {
    if (!selection) return;
    change(removeKeys(clip, selectedAxes(selection.axis), selection.time));
    select(undefined);
  }

  const controls: Controls = {
    values, curves: tracks, time: at, frame, insert,
    beginEdit() { pause(); doc.begin(); },
    endEdit() { doc.finish(); },
    edit(axis, value) {
      if (record || tracks[axis].some(key => key.time === at)) insert(axis, value);
      else {
        preview();
        pause();
        const staged = [...draft];
        staged[axis] = value;
        setDraft(staged);
      }
    },
  };

  // Capture one gesture against the starting pose. Pointer moves stage values
  // only. Auto-key commits the changed channels together on release.
  const beginDrag: PositionPreview['beginDrag'] = () => {
    pause();
    let last: Position | undefined;
    const session = previewSession.current;
    const current = () => session === previewSession.current;
    return {
      move(position) {
        if (!current()) return;
        last = position;
        setDraft(position.map((v, i) => v === values[i] ? draft[i] : v));
      },
      finish(cancelled) {
        if (!current() || !last) return;
        if (cancelled) {
          setDraft(draft);
        } else if (record) {
          let next = clip;
          const target = playing ? quantize(time) : at;
          last.forEach((v, i) => {
            if (v !== values[i]) next = insertKey(next, channels[i], target, v);
          });
          change(next);
          setDraft(last.map((v, i) => v === values[i] ? draft[i] : undefined));
          select({ axis: -1, time: target });
        }
      },
    };
  };
  // Invalidate captured drags if their player is stopped or detached.
  const previewSession = useRef(0);
  React.useLayoutEffect(() => {
    if (bound && node) return () => {
      previewSession.current++;
      node.setPositionPreview();
    };
  }, [bound, node]);

  React.useLayoutEffect(() => {
    if (bound && node) node.setPositionPreview({ position: values, beginDrag });
  });

  function pointer(event: React.PointerEvent<HTMLDivElement>) {
    const action = drag.current;
    if (!action) return;
    if (action.kind === 'pan') {
      scroll.current!.scrollLeft = action.left + action.x - event.clientX;
    } else if (action.kind === 'seek') {
      seek(quantize((event.clientX - event.currentTarget.getBoundingClientRect().left - 18) / scale));
    } else {
      const { axis, time } = action.key;
      const target = quantize(time + (event.clientX - action.x) / scale);
      const next = moveKeys(action.clip, selectedAxes(axis), time, target);
      const position = next === action.clip ? time : target;
      change(next);
      select({ axis, time: position });
      setClock(transport.seek(clip, position));
    }
  }

  const y = (value: number) => 129 - 90 * (value - low) / (high - low);
  const rows = expanded || curves ? [-1, 0, 1, 2] : [-1];
  const step = [1, 2, 5, 10, 15, 30].find(n => n * scale / fps >= 36) ?? Math.ceil(36 * fps / scale);
  const modes = new Set(selection && selectedAxes(selection.axis).flatMap(axis =>
    clip.tracks[0]?.channels[axis]?.filter(key => key.time === selection.time).map(key => key.interpolation) ?? []));

  function tool(label: string, icon: React.ReactNode, click: () => void, active?: boolean, disabled = false) {
    return <button title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={click}>
      {icon}
    </button>;
  }

  function assign(id?: number, replace = false) {
    if (!node || !player || !canAssign || node.scene.sceneHistoryPending || id === assigned) return;
    // Keep the preferred clip first. Reopening a scene restores the same choice.
    const clips = id ? assignments.filter(entry => entry.clipId !== id && !(replace && entry.clipId === doc.id))
      : assignments.slice(1);
    if (id) {
      const existing = assignments.find(entry => entry.clipId === id);
      const name = library.find(id)?.name ?? 'Clip';
      let alias = name;
      for (let n = 2; clips.some(entry => entry.alias === alias); n++) alias = name + ' ' + n;
      clips.unshift(existing ?? { alias, clipId: id });
    }
    const field = {
      get: () => player.settings.clips,
      replace: (value: typeof clips) => player.replace({ ...player.settings, clips: value }),
    };
    node.scene.setComponentProperty(node, {
      componentType: ComponentType.AnimationPlayer, path: ['clips'], grouping: 'discrete', field, defaultValue: [],
    }, clips);
    field.replace(clips);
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
      if (player && canAssign) assign(entry.itemId, copy);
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
    select(undefined);
    setDraft([]);
    doc.history(redo);
  }

  function selectClip(event: React.ChangeEvent<HTMLSelectElement>) {
    const id = Number(event.target.value);
    choose(id);
    if (id > 0 && canAssign) assign(id);
  }

  const clipOptions = clips.map(item => <option key={item.id} value={item.id}>
    {item.name}{item.temporary ? ' (sample)' : assignments.some(a => a.clipId === item.id) ? ' ✓' : ''}
    {item.error ? ' ⚠' : ''}
  </option>);
  const inspector = player ? (
    <div className={s.player}>
      <select aria-label="Player clip" value={doc.id} onChange={selectClip}>{clipOptions}</select>
      <button type="button" onClick={() => { show(); play(); }}>{playing ? 'Pause' : 'Play'}</button>
      <button type="button" onClick={stop} disabled={!bound}>Stop</button>
      <button type="button" onClick={() => { show(); preview(); }}>Edit clip</button>
      {canAssign && assigned && <button type="button" title="Remove the preferred clip from this player"
        onClick={() => assign()}>Unassign</button>}
      {canAssign && !doc.temporary && doc.id !== assigned &&
        <button type="button" onClick={() => assign(doc.id)}>Assign clip</button>}
      <small>
        {assigned ? 'Assigned · ' + assignments.map(a => library.find(a.clipId)?.name ?? 'Missing clip').join(', ')
          : 'No saved clip assigned'}
        {!canAssign && ' · Edit assignments in the prefab definition'}
        {doc.temporary && ' · Sample edits are temporary'}
      </small>
    </div>
  ) : 'A Transform is required.';

  return <PlayerPanel.Provider value={inspector}><Preview.Provider value={bound ? controls : null}>
    <div className={s.workspace}>
      <div className={s.viewport}>{viewport}</div>
      {open && <section className={s.panel} aria-label="Animation editor" style={{ height }}
        onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
            event.stopPropagation();
            if (!(event.target as HTMLElement).closest('input')) {
              event.preventDefault();
              history(event.shiftKey);
            }
            return;
          }
          if ((event.target as HTMLElement).closest('input, select')) return;
          if (event.key === 'Delete' || event.key === 'Backspace') remove();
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
          {tool('New clip', <Plus />, () => void create(false), undefined, creating || !project.projectItems)}
          {tool('Save as copy', <Copy />, () => void create(true), undefined, creating || !project.projectItems)}
          {tool('Undo animation edit', <Undo2 />, () => history(false), undefined, !doc.canUndo)}
          {tool('Redo animation edit', <Redo2 />, () => history(true), undefined, !doc.canRedo)}
          {player && tool('Preview on selected object', 'Preview', bound ? stop : preview, bound)}
          {tool('Auto-key preview values', <Circle fill="#c93942" color="#c93942" />, () => {
            if (!record) preview();
            setRecord(!record);
          }, record)}
          {tool('First frame', <SkipBack />, () => seek(0))}
          {tool('Previous frame', <StepBack />, () => seek(transport.stepFrame(clip, time, -1).time))}
          {tool(playing ? 'Pause' : 'Play', playing ? <Pause /> : <Play />, play)}
          {tool('Next frame', <StepForward />, () => seek(transport.stepFrame(clip, time, 1).time))}
          {tool('Stop', <Square />, stop)}
          {tool('Loop', <Repeat />, () => {
            pause();
            change({ ...clip, loop: !loop });
          }, loop)}
          <output>{frame} / {end} f</output>
          {tool('Snap to frames', <Magnet />, () => { seek(Math.round(frame) / fps); setSnap(!snap); }, snap)}
          {tool('Delete selected keys', <Trash2 />, remove, undefined, !selection)}
          {tool('Zoom out', <Minus />, () => setZoom(zoom / 2), undefined, zoom === 1)}
          {tool('Zoom in', <Plus />, () => setZoom(zoom * 2), undefined, zoom === 8)}
          {tool('Close animation', <X />, close)}
        </div>
        <div className={s.body}>
          <div className={s.labels}>
            <div>Transform <small>{fps} fps</small></div>
            {rows.map(axis => <div key={axis}>
              {axis < 0 ? <button disabled={curves} onClick={() => setExpanded(!expanded)}>
                {expanded || curves ? <ChevronDown /> : <ChevronRight />} Position
              </button> : <>
                <b style={{ color: colors[axis] }}>{axes[axis]}</b>
                <Value axis={axis} controls={controls} />
              </>}
              <KeyButton axis={axis} controls={controls} />
            </div>)}
          </div>
          <div className={s.scroll} ref={scroll}>
            <div className={s.timeline} style={{ width: x(duration) + 18 }} tabIndex={0}
              onPointerDown={e => {
                if (e.button > 1) return;
                e.preventDefault();
                e.currentTarget.focus({ preventScroll: true });
                e.currentTarget.setPointerCapture(e.pointerId);
                const mark = (e.target as HTMLElement).closest<HTMLElement>('[data-time]');
                if (e.button === 1 || e.shiftKey) {
                  drag.current = { kind: 'pan', left: scroll.current!.scrollLeft, x: e.clientX };
                } else if (mark) {
                  const key = { axis: Number(mark.dataset.axis), time: Number(mark.dataset.time) };
                  seek(key.time);
                  select(key);
                  doc.begin();
                  drag.current = { kind: 'key', key, clip, x: e.clientX };
                } else {
                  drag.current = { kind: 'seek' };
                  pointer(e);
                }
              }}
              onPointerMove={pointer}
              onPointerCancel={() => {
                const action = drag.current;
                if (action?.kind === 'key') {
                  doc.finish(true);
                  seek(action.key.time);
                }
              }}
              onLostPointerCapture={() => {
                if (drag.current?.kind === 'key') doc.finish();
                drag.current = undefined;
              }}>
              {Array.from({ length: end / step + 1 }, (_, i) =>
                <span key={i} className={s.tick} style={{ left: x(i * step / fps) }}>{i * step}</span>)}
              {curves && <svg width={x(duration) + 18} height={145}>
                {tracks.map((track, i) => track.length > 0 && <polyline key={i} fill="none"
                  stroke={colors[i]} strokeWidth={2} points={curvePoints(track, duration, x, y)} />)}
              </svg>}
              {rows.map(axis => {
                if (curves && axis < 0) return null;
                const marks = axis < 0 ? all.map(time => ({ id: time, time, value: 0 })) : tracks[axis];
                return marks.map(key => <span key={axis + '/' + key.id} className={s.key}
                  title={(axes[axis] ?? 'Position') + ' · Frame ' + round(key.time * fps)}
                  data-time={key.time} data-axis={axis}
                  style={{ left: x(key.time), top: curves ? y(key.value) : 69 + axis * 28,
                    background: selection?.axis === axis && selection.time === key.time
                      ? '#ffb727' : colors[axis] ?? '#354963' }} />);
              })}
              <div className={s.head} style={{ left: playheadX }} />
            </div>
          </div>
        </div>
        <footer>
          {tool('Dope Sheet', 'Dope Sheet', () => setCurves(false), !curves)}
          {tool('Curves', 'Curves', () => setCurves(true), curves)}
          <select aria-label="Key interpolation" title="Interpolation from the selected key to the next"
            disabled={!selection} value={modes.size === 1 ? [...modes][0] : ''}
            onChange={e => {
              if (selection) {
                const mode = e.target.value as Interpolation;
                change(setInterpolation(clip, selectedAxes(selection.axis), selection.time, mode));
              }
            }}>
            <option value="" disabled>{selection ? 'Mixed' : 'Select key'}</option>
            <option value="linear">Linear</option>
            <option value="step">Step</option>
          </select>
          <strong>{record ? 'Auto-key' : draft.some(v => v !== undefined) ? 'Unkeyed pose'
            : doc.temporary ? 'Sample' : doc.error ? 'Unsaved' : doc.dirty ? 'Saving…' : 'Shared clip · Saved'}</strong>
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
    {children}
  </Preview.Provider></PlayerPanel.Provider>;
});

export default AnimationDock;
