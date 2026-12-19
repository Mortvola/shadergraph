import React from 'react';
import { ChevronDown, ChevronRight, Maximize2, RotateCcw, X } from 'lucide-react';
import { environmentCubes, resolutionNotice, type EnvironmentCube } from '../Environment/EnvironmentCube';
import type { EnvironmentState } from '../Environment/EnvironmentManager';
import { createPreviewRenderer, type PreviewView } from '../Environment/PreviewRenderer';
import type { EnvironmentMetadata } from '../Project/Types/EnvironmentProjectItem';
import { gpu } from '../Renderer/Gpu';
import styles from './EnvironmentPreview.module.scss';

const initial: PreviewView = { perspective: false, yaw: 0, pitch: 0, exposure: 0 };

function PreviewCanvas({ cube, view, setView, onError }: {
  cube: EnvironmentCube;
  view: PreviewView;
  setView: React.Dispatch<React.SetStateAction<PreviewView>>;
  onError: (message: string) => void;
}) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const latest = React.useRef(view);
  const redraw = React.useRef<() => void>();
  const drag = React.useRef<{ id: number; x: number; y: number }>();

  React.useLayoutEffect(() => {
    latest.current = view;
    redraw.current?.();
  }, [view]);

  React.useLayoutEffect(() => {
    const canvas = ref.current!;
    const controller = new AbortController();
    const device = gpu.d;
    if (!device) return;
    let frame = 0;
    let observer: ResizeObserver | undefined;
    const fail = (cause: unknown) => {
      if (!controller.signal.aborted) onError(cause instanceof Error ? cause.message : 'Preview failed.');
    };
    createPreviewRenderer(canvas, device, cube, controller.signal).then(draw => {
      if (controller.signal.aborted) return;
      const schedule = () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (controller.signal.aborted || gpu.d !== device) return;
          try {
            draw(latest.current);
          } catch (cause) {
            fail(cause);
          }
        });
      };
      redraw.current = schedule;
      observer = new ResizeObserver(schedule);
      observer.observe(canvas);
      schedule();
    }).catch(fail);
    return () => {
      redraw.current = undefined;
      observer?.disconnect();
      cancelAnimationFrame(frame);
      controller.abort();
    };
  }, [cube, onError]);

  const rotate = React.useCallback((dx: number, dy: number) => {
    const width = Math.max(1, ref.current!.clientWidth);
    setView(previous => {
      const scale = (previous.perspective ? 2 : 2 * Math.PI) / width;
      return {
        ...previous,
        yaw: (previous.yaw + dx * scale) % (2 * Math.PI),
        pitch: previous.perspective
          ? Math.max(-Math.PI / 2, Math.min(Math.PI / 2, previous.pitch - dy * scale)) : previous.pitch,
      };
    });
  }, [setView]);

  React.useEffect(() => {
    const canvas = ref.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
      const horizontal = !latest.current.perspective && Math.abs(event.deltaY) > Math.abs(event.deltaX)
        ? event.deltaY : event.deltaX;
      rotate(horizontal * unit, event.deltaY * unit);
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [rotate]);

  return <canvas ref={ref} aria-label="Environment preview" tabIndex={0}
    title={view.perspective ? 'Drag or scroll to look around' : 'Drag or scroll to rotate the panorama'}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (!start || start.id !== event.pointerId) return;
      rotate(start.x - event.clientX, start.y - event.clientY);
      start.x = event.clientX;
      start.y = event.clientY;
    }}
    onLostPointerCapture={() => { drag.current = undefined; }}
    onKeyDown={event => {
      const dx = event.key === 'ArrowLeft' ? -12 : event.key === 'ArrowRight' ? 12 : 0;
      const dy = event.key === 'ArrowUp' ? -12 : event.key === 'ArrowDown' ? 12 : 0;
      if (dx || dy) {
        event.preventDefault();
        event.stopPropagation();
        rotate(dx, dy);
      }
    }}
  />;
}

function ActivePreview({ asset }: { asset: EnvironmentMetadata }) {
  const [state, setState] = React.useState<EnvironmentState<EnvironmentCube>>({ status: 'loading' });
  const [error, setError] = React.useState('');
  const [attempt, setAttempt] = React.useState(0);
  const [view, setView] = React.useState(initial);
  const [expanded, setExpanded] = React.useState(false);
  const dialog = React.useRef<HTMLDialogElement>(null);

  React.useLayoutEffect(() => {
    const lease = environmentCubes.acquire(asset, () => setState(lease.state));
    if (attempt) lease.retry();
    setState(lease.state);
    return () => lease.release();
  }, [asset, attempt]);

  React.useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    modal.showModal();
    return () => modal.close();
  }, [expanded]);

  const failure = error || (state.status === 'error' && state.error.message);
  const notice = state.status === 'ready' && resolutionNotice(state.resource, asset.width);
  const preview = <div className={styles.preview}>
    <div className={styles.toolbar}>
      {['Panorama', 'Perspective'].map((mode, index) => (
        <button key={mode} type="button" aria-pressed={view.perspective === (index === 1)}
          onClick={() => setView({ ...view, perspective: index === 1 })}>{mode}</button>
      ))}
      <button type="button" title="Reset view and exposure" aria-label="Reset view and exposure"
        onClick={() => setView({ ...initial, perspective: view.perspective })}><RotateCcw size={15} /></button>
      <button type="button" title={expanded ? 'Close expanded preview' : 'Expand preview'}
        aria-label={expanded ? 'Close expanded preview' : 'Expand preview'} onClick={() => setExpanded(!expanded)}>
        {expanded ? <X size={17} /> : <Maximize2 size={15} />}
      </button>
    </div>
    <div className={styles.image} style={{ aspectRatio: view.perspective ? '16 / 9' : '2 / 1' }}>
      {failure ? <div role="alert">{failure}
        <button type="button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Retry</button>
      </div> : state.status === 'ready'
        ? <PreviewCanvas cube={state.resource} view={view} setView={setView} onError={setError} />
        : <div role="status">{state.status === 'waiting' ? 'Waiting for GPU…' : 'Loading preview…'}</div>}
    </div>
    {notice && <div role="status">{notice}</div>}
    <label className={styles.exposure}>Exposure
      <input type="range" aria-label="Preview exposure" min={-10} max={10} step={0.1} value={view.exposure}
        onChange={event => setView({ ...view, exposure: event.currentTarget.valueAsNumber })} />
      <output>{view.exposure.toFixed(1)} EV</output>
    </label>
  </div>;

  return expanded
    ? <dialog ref={dialog} className={styles.dialog} role="dialog" aria-label="Expanded environment preview"
      onCancel={() => setExpanded(false)}>{preview}</dialog>
    : preview;
}

export default function EnvironmentPreview({ asset }: { asset: EnvironmentMetadata }) {
  const [open, setOpen] = React.useState(true);
  return <>
    <button className={styles.toggle} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />} Preview
    </button>
    {open && <ActivePreview asset={asset} />}
  </>;
}
