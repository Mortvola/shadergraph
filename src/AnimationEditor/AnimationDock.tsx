import React, { useContext, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Circle, Diamond, Film, Magnet, Minus, Pause, Play, Plus,
  Repeat, SkipBack, Square, StepBack, StepForward, Trash2, X } from 'lucide-react';
import { PanelTitle } from '../Widgets/PanelTitle';
import NumberInput from '../Inspector/NumberInput';
import { end, examples, fps, move, sample, sorted, type Track } from './demo';
import s from './AnimationDock.module.scss';

const axes = ['X', 'Y', 'Z'];
const colors = ['#be4140', '#208146', '#2769cc'];
const round = (value: number) => Number(value.toFixed(3));
const clamp = (value: number) => Math.min(end, Math.max(0, value));

type Controls = {
  values: number[], tracks: Track[], frame: number,
  edit: (axis: number, value: number) => void,
  insert: (axis: number) => void,
  pause: () => void,
};
const Preview = React.createContext<Controls | null>(null);

function KeyButton({ axis, controls }: { axis: number, controls: Controls }) {
  const tracks = controls.tracks.filter((_, i) => axis === -1 || axis === i);
  const keyed = tracks.filter(track => track.has(controls.frame)).length;
  const title = 'Key preview position ' + (axes[axis] ?? 'XYZ') + ' at frame ' + controls.frame;
  return <button type="button" title={title} aria-label={title} onClick={() => controls.insert(axis)}
    style={{ color: keyed || tracks.some(t => t.size) ? '#155ea8' : '#747b82' }}>
    <Diamond size={13} fill={keyed === tracks.length ? 'currentColor' : keyed ? '#9bc6ec' : 'none'} />
  </button>;
}

function Value({ axis, controls }: { axis: number, controls: Controls }) {
  return <NumberInput ariaLabel={'Preview position ' + axes[axis]} value={round(controls.values[axis])}
    onFocus={controls.pause} onChange={value => controls.edit(axis, value)} onEditEnd={controls.pause} />;
}

// Keep the actual scene fields and their persistence callbacks separate.
export function PreviewPosition() {
  const controls = useContext(Preview);
  if (!controls) return null;
  return <>
    <span className={s.label}>Preview XYZ</span>
    <div className={s.inspector}>
      {axes.map((name, axis) => <Value key={name} axis={axis} controls={controls} />)}
      <KeyButton controls={controls} axis={-1} />
    </div>
  </>;
}

type Props = { open: boolean, close: () => void, viewport: React.ReactNode, children: React.ReactNode };
type Selection = { axis: number, time: number };
type Drag = { kind: 'seek' } | { kind: 'pan', left: number, x: number }
  | { kind: 'key', key: Selection, tracks: Track[], x: number };

export default function AnimationDock({ open, close, viewport, children }: Props) {
  const [clips, setClips] = useState(examples);
  const [index, setIndex] = useState(0);
  const clip = clips[index];
  const { tracks, loop } = clip;
  const [height, setHeight] = useState(250);
  const [playing, setPlaying] = useState(false);
  const [record, setRecord] = useState(false);
  const [snap, setSnap] = useState(true);
  const [expanded, setExpanded] = useState(true);
  const [curves, setCurves] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(600);
  const [frame, setFrame] = useState(0);
  const [draft, setDraft] = useState<(number | undefined)[]>([]);
  const [selection, select] = useState<Selection>();
  const drag = useRef<Drag>();
  const scroll = useRef<HTMLDivElement>(null);
  const values = tracks.map((track, i) => draft[i] ?? sample(track, frame));
  const scale = (Math.max(140, width) * zoom - 36) / end;
  const x = (time: number) => 18 + time * scale;
  const quantize = (time: number) => (snap ? Math.round : round)(clamp(time));
  const pause = () => setPlaying(false);

  useEffect(() => {
    if (!open) {
      setPlaying(false);
      setRecord(false);
      setDraft([]);
      drag.current = undefined;
      return;
    }
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(scroll.current!);
    return () => observer.disconnect();
  }, [open]);

  // Follow the playhead on transport changes without fighting manual panning.
  const playheadX = x(frame);
  React.useLayoutEffect(() => {
    const view = scroll.current;
    if (!view || drag.current) return;
    if (playheadX < view.scrollLeft + 12 || playheadX > view.scrollLeft + view.clientWidth - 12) {
      view.scrollLeft = playheadX - view.clientWidth / 2;
    }
  }, [playheadX, width, open]);

  const startFrame = useRef(0);
  useEffect(() => {
    if (!playing || !open) return;
    const start = performance.now();
    let request: number;
    function tick(now: number) {
      const time = startFrame.current + Math.max(0, now - start) * fps / 1000;
      setFrame(Math.floor(loop ? time % end : clamp(time)));
      if (!loop && time >= end) setPlaying(false);
      else request = requestAnimationFrame(tick);
    }
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [playing, open, loop]);

  function seek(time: number) {
    pause();
    setDraft([]);
    select(undefined);
    setFrame(clamp(time));
  }

  function play() {
    if (playing) return pause();
    startFrame.current = frame === end ? 0 : frame;
    setDraft([]);
    select(undefined);
    setPlaying(true);
  }

  function change(next: Track[]) {
    setClips(previous => previous.map((item, i) => i === index ? { ...item, tracks: next } : item));
  }

  function insert(axis: number, value?: number) {
    pause();
    change(tracks.map((track, i) => axis === -1 || axis === i
      ? new Map(track).set(frame, value ?? values[i]) : track));
    setDraft(draft.map((v, i) => axis === -1 || axis === i ? undefined : v));
    select({ axis, time: frame });
  }

  function remove() {
    if (!selection) return;
    change(tracks.map((track, i) => {
      const copy = new Map(track);
      if (selection.axis === -1 || selection.axis === i) copy.delete(selection.time);
      return copy;
    }));
    select(undefined);
  }

  const controls: Controls = { values, tracks, frame, insert, pause, edit(axis, value) {
    pause();
    if (record || tracks[axis].has(frame)) insert(axis, value);
    else {
      const staged = [...draft];
      staged[axis] = value;
      setDraft(staged);
    }
  } };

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
      const next = move(action.tracks, axis, time, target);
      const at = next === action.tracks ? time : target;
      change(next);
      select({ axis, time: at });
      setFrame(at);
    }
  }

  const all = [...new Set(tracks.flatMap(t => [...t.keys()]))].sort((a, b) => a - b);
  const low = Math.min(0, ...tracks.flatMap(t => [...t.values()]));
  const high = Math.max(1, ...tracks.flatMap(t => [...t.values()]));
  const y = (value: number) => 129 - 90 * (value - low) / (high - low);
  const rows = expanded || curves ? [-1, 0, 1, 2] : [-1];
  const step = [1, 2, 5, 10, 15, 30].find(n => n * scale >= 36) ?? 30;

  function tool(label: string, icon: React.ReactNode, click: () => void, active?: boolean, disabled = false) {
    return <button title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={click}>
      {icon}
    </button>;
  }

  return <Preview.Provider value={open ? controls : null}>
    <div className={s.workspace}>
      <div className={s.viewport}>{viewport}</div>
      {open && <section className={s.panel} aria-label="Animation mockup" style={{ height }}
        onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') event.stopPropagation();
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
          <select aria-label="Animation clip" value={index} onChange={e => { seek(0); setIndex(+e.target.value); }}>
            {clips.map((item, i) => <option key={i} value={i}>{item.name}</option>)}
          </select>
          {tool('New clip', <Plus />, () => {
            const name = window.prompt('Name this temporary clip', 'Clip ' + (clips.length + 1))?.trim();
            if (!name) return;
            seek(0);
            setClips([...clips, { name, loop: false, tracks: axes.map(() => new Map()) }]);
            setIndex(clips.length);
          })}
          {tool('Auto-key preview values', <Circle fill="#c93942" color="#c93942" />, () => setRecord(!record), record)}
          {tool('First frame', <SkipBack />, () => seek(0))}
          {tool('Previous frame', <StepBack />, () => seek(Math.ceil(frame) - 1))}
          {tool(playing ? 'Pause' : 'Play', playing ? <Pause /> : <Play />, play)}
          {tool('Next frame', <StepForward />, () => seek(Math.floor(frame) + 1))}
          {tool('Stop', <Square />, () => { seek(0); setRecord(false); })}
          {tool('Loop', <Repeat />, () => {
            pause();
            setClips(clips.map((item, i) => i === index ? { ...item, loop: !loop } : item));
          }, loop)}
          <output>{frame} / {end} f</output>
          {tool('Snap to frames', <Magnet />, () => { seek(Math.round(frame)); setSnap(!snap); }, snap)}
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
            <div className={s.timeline} style={{ width: x(end) + 18 }} tabIndex={0}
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
                  drag.current = { kind: 'key', key, tracks, x: e.clientX };
                } else {
                  drag.current = { kind: 'seek' };
                  pointer(e);
                }
              }}
              onPointerMove={pointer}
              onPointerCancel={() => {
                const action = drag.current;
                if (action?.kind === 'key') {
                  change(action.tracks);
                  seek(action.key.time);
                }
              }}
              onLostPointerCapture={() => { drag.current = undefined; }}>
              {Array.from({ length: end / step + 1 }, (_, i) =>
                <span key={i} className={s.tick} style={{ left: x(i * step) }}>{i * step}</span>)}
              {curves && <svg width={x(end) + 18} height={145}>
                {tracks.map((track, i) => track.size > 0 && <polyline key={i} fill="none"
                  stroke={colors[i]} strokeWidth={2}
                  points={[[0, sample(track, 0)], ...sorted(track), [end, sample(track, end)]]
                    .map(([t, v]) => x(t) + ',' + y(v)).join(' ')} />)}
              </svg>}
              {rows.map(axis => {
                if (curves && axis < 0) return null;
                const times = axis < 0 ? all : [...tracks[axis].keys()];
                return times.map(time => <span key={axis + '/' + time} className={s.key}
                  title={(axes[axis] ?? 'Position') + ' · Frame ' + time} data-time={time} data-axis={axis}
                  style={{ left: x(time), top: curves ? y(tracks[axis].get(time)!) : 69 + axis * 28,
                    background: selection?.axis === axis && selection.time === time
                      ? '#ffb727' : colors[axis] ?? '#354963' }} />);
              })}
              <div className={s.head} style={{ left: x(frame) }} />
            </div>
          </div>
        </div>
        <footer>
          {tool('Dope Sheet', 'Dope Sheet', () => setCurves(false), !curves)}
          {tool('Curves', 'Curves', () => setCurves(true), curves)}
          <strong>{record ? 'Auto-key' : draft.some(v => v !== undefined) ? 'Unkeyed pose' : 'Preview only'}</strong>
          <span>Temporary data · Shift-drag to pan</span>
        </footer>
      </section>}
    </div>
    {children}
  </Preview.Provider>;
}
