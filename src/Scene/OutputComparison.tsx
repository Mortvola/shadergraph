import React from 'react';
import Modal from 'react-bootstrap/Modal';
import type Renderer from '../Renderer/Renderer';
import type SceneNode from './Types/SceneNode';
import { captureOutput, differences, type Capture } from './OutputCapture';
import styles from './OutputComparison.module.scss';

type Side = 'Before' | 'After';
type Pair = Partial<Record<Side, Capture>>;

function useImage(image?: Blob) {
  const [url, setUrl] = React.useState<string>();
  React.useLayoutEffect(() => {
    const next = image && URL.createObjectURL(image);
    setUrl(next);
    return () => { if (next) URL.revokeObjectURL(next); };
  }, [image]);
  return url;
}

function ImagePair({ before, after, aspect }: { before: string, after: string, aspect: number }) {
  const [zoom, setZoom] = React.useState(1);
  const [split, setSplit] = React.useState(50);
  const [mode, setMode] = React.useState<'Before' | 'Split' | 'After'>('Split');
  function drag(event: React.PointerEvent<HTMLInputElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setSplit(Math.min(100, Math.max(0, Math.round((event.clientX - rect.left) / rect.width * 100))));
  }
  const divider = mode === 'Split' ? split : mode === 'Before' ? 100 : 0;
  return <>
    <div className={styles.row}>
      {(['Before', 'Split', 'After'] as const).map(label =>
        <button key={label} aria-pressed={mode === label} onClick={() => setMode(label)}>{label}</button>)}
      <label>Zoom <select value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        {[1, 2, 4, 8].map(value => <option key={value} value={value}>{value === 1 ? 'Fit' : value + '×'}</option>)}
      </select></label>
      <small>Before on the left · After on the right · Scroll to inspect details</small>
    </div>
    <div className={styles.scroll}>
      <div className={styles.images} style={{ width: `min(${zoom * 100}%, ${zoom * aspect * 60}vh)` }}>
        <img src={after} alt="After" draggable={false} />
        <img src={before} alt="Before" draggable={false}
          style={{ clipPath: 'inset(0 ' + (100 - divider) + '% 0 0)' }} />
        {mode === 'Split' && <>
          <span style={{ left: split + '%' }} />
          <input aria-label="Comparison divider" type="range" value={split} min={0} max={100}
            onPointerDown={event => {
              event.preventDefault();
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag(event);
            }}
            onPointerMove={drag}
            onChange={event => setSplit(event.target.valueAsNumber)} />
        </>}
      </div>
    </div>
  </>;
}

type Props = { root: SceneNode, renderer: Renderer, output: boolean, scale: number };

export default function OutputComparison({ root, renderer, output, scale }: Props) {
  const [open, setOpen] = React.useState(false);
  const [pair, setPair] = React.useState<Pair>({});
  const [width, setWidth] = React.useState('');
  const [variable, setVariable] = React.useState('');
  const [error, setError] = React.useState('');
  const [job, setJob] = React.useState<AbortController>();
  React.useLayoutEffect(() => {
    setPair({});
    setWidth('');
    setVariable('');
    setError('');
    setOpen(false);
  }, [root]);
  React.useLayoutEffect(() => {
    if (!output) setOpen(false);
    return () => job?.abort();
  }, [output, root, renderer, scale, job]);

  async function capture(side: Side) {
    const task = new AbortController();
    setJob(task);
    setError('');
    try {
      const result = await captureOutput(renderer, root, scale, task.signal, width ? Number(width) : undefined);
      if (!task.signal.aborted) setPair(previous => ({ ...previous, [side]: result }));
    } catch (e) {
      if (!task.signal.aborted) setError(e instanceof Error ? e.message : 'Capture failed.');
    } finally {
      setJob(undefined);
    }
  }

  const before = useImage(open ? pair.Before?.image : undefined);
  const after = useImage(open ? pair.After?.image : undefined);
  const a = pair.Before?.metadata;
  const b = pair.After?.metadata;
  const diff = React.useMemo(() => a && b && differences(a, b), [a, b]);
  const metadata = React.useMemo(() => open && (a || b) ? new Blob([JSON.stringify({
    intendedChange: variable, Before: a, After: b, differences: diff,
  }, null, 2)], { type: 'application/json' }) : undefined, [open, variable, a, b, diff]);
  const report = useImage(metadata);

  if (!output) return null;
  return <>
    <button type="button" onClick={() => setOpen(true)}>Compare</button>
    <Modal size="xl" show={open} animation={false} onHide={() => { job?.abort(); setOpen(false); }}>
      <Modal.Header closeButton><Modal.Title>Compare Output</Modal.Title></Modal.Header>
      <Modal.Body className={styles.body}>
        <p>Capture Before, close to edit the scene, then return for After. Use the same Output size and camera.
          Pause playback for a specific time. Captures last until the scene closes.</p>
        <label>Capture width (px) <input type="number" min={1} placeholder="Current Output" disabled={!!job}
          value={width} onChange={event => setWidth(event.target.value)} />
          <small> Leave blank to use the viewport. A custom width keeps the camera aspect at full resolution.</small>
        </label>
        <div className={styles.row}>
          {(['Before', 'After'] as const).map(side => {
            const data = pair[side]?.metadata;
            return <React.Fragment key={side}>
              <button disabled={!!job || (side === 'After' && !a)} onClick={() => void capture(side)}>
                {data ? 'Recapture' : 'Capture'} {side}
              </button>
              {data && <small>{data.width} × {data.height} · Revision {data.revision} ·
                {data.actualEV.toFixed(2)} EV</small>}
            </React.Fragment>;
          })}
          {job && <button onClick={() => job.abort()}>Cancel capture</button>}
        </div>
        {job && <p role="status">Waiting for stable Output…</p>}
        {error && <p role="alert">{error}</p>}
        <label>Intended change <input placeholder="e.g. Evening lighting" value={variable}
          onChange={event => setVariable(event.target.value)} /></label>
        {a && b && diff && <>
          {diff.mismatches.length
            ? <p role="alert">Unmatched captures. Correct {diff.mismatches.join(', ')} and recapture.</p>
            : before && after && <ImagePair before={before} after={after} aspect={a.width / a.height} />}
          <strong>{diff.changes.length ? 'Changed settings' : 'No setting changes'}</strong>
          {diff.changes.map(key => <details key={key}>
            <summary>{key}</summary>
            <pre>Before {JSON.stringify(a[key], null, 2)}{'\n'}After {JSON.stringify(b[key], null, 2)}</pre>
          </details>)}
        </>}
        {before && !b && <img className={styles.single} alt="Before" src={before} />}
        <div className={styles.row}>
          {before && <a download="Before.png" href={before}>Before PNG</a>}
          {after && <a download="After.png" href={after}>After PNG</a>}
          {report && <a download="Comparison.json" href={report}>Export metadata</a>}
          {a && <button disabled={!!job} onClick={() => { setPair({}); setVariable(''); setError(''); }}>
            Clear captures</button>}
        </div>
      </Modal.Body>
    </Modal>
  </>;
}
