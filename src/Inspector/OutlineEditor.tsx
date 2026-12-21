import React from 'react';
import { decodeOutline, outlineLimits } from '../Renderer/Drawables/Shapes/OutlineDefinition';
import type { Outline, OutlineDefinition, OutlinePoint } from '../Renderer/Drawables/Shapes/OutlineDefinition';
import { sampleOutline } from '../Renderer/Drawables/Shapes/sampleOutline';
import NumberInput from './NumberInput';
import { deleteKnot, insertKnot, moveControl, toggleCurve } from './outlineEdits';
import type { Control } from './outlineEdits';
import styles from './OutlineEditor.module.scss';

type Props = {
  definition: OutlineDefinition;
  selectionKey: React.Key;
  readOnly?: boolean;
  onInvalidPreview?: () => void;
  validate?: (outline: Outline) => string | undefined;
  onCommit: (outline: Outline) => void;
  onPreview?: (outline: Outline | null) => void;
};

type Drag = { id: number; target: SVGSVGElement; control: Control; index: number; start: OutlinePoint };
type Preview = { outline: Outline; sample: ReturnType<typeof sampleOutline> };

function projection({ outline, width, depth }: OutlineDefinition) {
  const xs = [-0.5, 0.5], zs = [-0.5, 0.5];
  for (const knot of outline) {
    for (const delta of [undefined, knot.incoming, knot.outgoing]) {
      xs.push(knot.x + (delta?.x ?? 0));
      zs.push(knot.z + (delta?.z ?? 0));
    }
  }
  const x = Math.min(...xs), z = Math.min(...zs);
  const w = Math.max(...xs) - x, h = Math.max(...zs) - z;
  const scale = Math.min(274 / (w * width), 198 / (h * depth));
  const sx = width * scale, sz = depth * scale;
  const origin = { x: 160 - (x + w / 2) * sx, y: 122 + (z + h / 2) * sz };
  return {
    origin,
    screen: (p: OutlinePoint) => ({ x: origin.x + p.x * sx, y: origin.y - p.z * sz }),
    sample: (p: OutlinePoint) => [origin.x + p.x * scale, origin.y - p.z * scale].join(','),
    local(svg: SVGSVGElement, event: React.PointerEvent) {
      const cursor = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
      return { x: (cursor.x - origin.x) / sx, z: (origin.y - cursor.y) / sz };
    },
  };
}

// The host supplies a stable committed snapshot. Previews never replace that
// snapshot. Switching owners also cancels a gesture on a shared definition.
export default function OutlineEditor(props: Props) {
  return <Session key={props.selectionKey} {...props} />;
}

function Session({ definition, validate, onInvalidPreview, onCommit, onPreview, readOnly }: Props) {
  const { outline, width, depth } = definition;
  const view = React.useMemo(() => projection(definition), [definition]);
  const original = React.useMemo(() => sampleOutline(definition), [definition]);
  const [index, setIndex] = React.useState(0);
  const [adding, setAdding] = React.useState(false);
  const [issue, setIssue] = React.useState('');
  const [preview, setPreview] = React.useState<Preview>();
  const [inputRevision, resetInputs] = React.useReducer(n => n + 1, 0);
  const editing = React.useRef(false);
  const draft = React.useRef<Preview>();
  const invalidDraft = React.useRef(false);
  const drag = React.useRef<Drag>();
  const errorId = React.useId();
  const active = Math.min(index, outline.length - 1);
  const points = preview?.outline ?? outline;
  const sample = preview?.sample ?? original;
  const knot = points[active];
  const full = outline.length >= outlineLimits.maxKnots;
  const minimum = outline.length <= outlineLimits.minKnots;
  const notify = React.useRef(onPreview);
  React.useLayoutEffect(() => { notify.current = onPreview; });

  function release() {
    const pointer = drag.current;
    drag.current = undefined;
    if (pointer?.target.hasPointerCapture(pointer.id)) pointer.target.releasePointerCapture(pointer.id);
  }

  function clearPreview() {
    if (draft.current) notify.current?.(null);
    draft.current = undefined;
    setPreview(undefined);
  }

  function cancel() {
    release();
    clearPreview();
    setAdding(false);
    setIssue('');
  }

  React.useLayoutEffect(() => {
    setPreview(undefined);
    setAdding(false);
    setIssue('');
    if (editing.current) {
      editing.current = false;
      resetInputs();
    }
    setIndex(i => Math.min(i, outline.length - 1));
    const blur = () => { if (drag.current) cancel(); else setAdding(false); };
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('blur', blur);
      release();
      if (draft.current) notify.current?.(null);
      draft.current = undefined;
    };
  }, [definition, readOnly]);

  function invalid(message: string) {
    // A live scene can retain the last valid surface while the user repairs
    // a draft. Neither pointer release nor an external command may save it.
    invalidDraft.current = true;
    if (draft.current && onInvalidPreview) onInvalidPreview();
    else clearPreview();
    setIssue(message);
  }

  function update(next: Outline, commitIndex?: number) {
    if (readOnly) return;
    let value: Preview;
    try {
      const snapshot = decodeOutline(next);
      const reason = validate?.(snapshot);
      if (reason) return invalid(reason);
      value = { outline: snapshot, sample: sampleOutline({ ...definition, outline: snapshot }) };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      invalid(error.message);
      return;
    }
    setIssue('');
    if (commitIndex !== undefined) {
      setAdding(false);
      setIndex(commitIndex);
      onCommit(value.outline);
    } else {
      invalidDraft.current = false;
      draft.current = value;
      setPreview(value);
      notify.current?.(value.outline);
    }
  }

  function finish() {
    const value = draft.current;
    release();
    if (value && !invalidDraft.current && !readOnly && JSON.stringify(value.outline) !== JSON.stringify(outline)) {
      onCommit(value.outline);
    }
    clearPreview();
  }

  function select(i: number) {
    cancel();
    setIndex((i + outline.length) % outline.length);
  }

  function remove() {
    if (!minimum && !readOnly) update(deleteKnot(outline, active), Math.min(active, outline.length - 2));
  }

  function handleKey(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') cancel();
    else if (adding || drag.current || event.metaKey || event.ctrlKey
      || event.target instanceof HTMLInputElement) return;
    else if (event.key === 'ArrowLeft') select(active - 1);
    else if (event.key === 'ArrowRight') select(active + 1);
    else if (event.key === 'Delete' || event.key === 'Backspace') remove();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function begin(event: React.PointerEvent<SVGCircleElement>, i: number, control: Control) {
    if (event.button !== 0 || drag.current || adding) return;
    event.stopPropagation();
    const svg = event.currentTarget.ownerSVGElement!;
    svg.focus();
    select(i);
    if (readOnly) return;
    svg.setPointerCapture(event.pointerId);
    drag.current = { target: svg, id: event.pointerId, control, index: i, start: view.local(svg, event) };
  }

  function move(event: React.PointerEvent<SVGSVGElement>) {
    const pointer = drag.current;
    if (!pointer || event.pointerId !== pointer.id) return;
    const { control, index: i, start } = pointer;
    const cursor = view.local(pointer.target, event);
    const value = control === 'anchor' ? outline[i] : outline[i][control]!;
    update(moveControl(outline, i, control, {
      x: value.x + (cursor.x - start.x), z: value.z + (cursor.z - start.z),
    }));
  }

  function fields(control: Control, label: string) {
    const value = control === 'anchor' ? knot : knot[control];
    if (!value) return null;
    return <div className={styles.fields} key={control + active + '-' + inputRevision}>
      <span>{label}</span>
      {(['x', 'z'] as const).map(axis => {
        const scale = axis === 'x' ? width : depth;
        const name = axis.toUpperCase();
        return <label key={axis}>{name}
          <NumberInput ariaLabel={label + ' ' + name} readOnly={readOnly} value={value[axis] * scale}
            ariaInvalid={!!issue} ariaDescribedBy={issue ? errorId : undefined}
            onFocus={() => { cancel(); editing.current = true; }}
            onEditEnd={() => { editing.current = false; finish(); setIssue(''); }}
            onEditCancel={cancel}
            onInvalidInput={() => invalid('Enter a finite distance in metres.')}
            onChange={n => update(moveControl(outline, active, control, { ...value, [axis]: n / scale }))} />
        </label>;
      })}
    </div>;
  }

  const anchor = view.screen(knot);
  const next = (active + 1) % points.length;
  const line = sample.points.filter(p => p.edge === active);
  line.push(sample.points.find(p => p.edge === next)!);
  return <div className={styles.editor} onKeyDown={handleKey}>
    <div className={styles.toolbar}>
      <button type="button" aria-label="Previous knot" onClick={() => select(active - 1)}>‹</button>
      <span aria-live="polite">Knot {active + 1} of {points.length}</span>
      <button type="button" aria-label="Next knot" onClick={() => select(active + 1)}>›</button>
      <span>{sample.perimeter.toFixed(3)} m</span>
    </div>
    <svg viewBox="0 0 320 244" tabIndex={0} aria-label="Outline in the X Z plane"
      className={adding ? styles.adding : undefined}
      onPointerDown={event => {
        if (!adding || event.button !== 0) return;
        event.currentTarget.focus();
        update(insertKnot(outline, active, view.local(event.currentTarget, event)), active + 1);
      }}
      onPointerMove={move}
      onPointerUp={event => { if (drag.current?.id === event.pointerId) finish(); }}
      onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) cancel(); }}
      onPointerCancel={event => { if (drag.current?.id === event.pointerId) cancel(); }}>
      <path className={styles.axes} d={`M 0 ${view.origin.y} H 320 M ${view.origin.x} 0 V 244`} />
      <text x={9} y={15}>+Z ↑</text><text x={278} y={236}>+X →</text>
      <polygon points={sample.points.map(view.sample).join(' ')} />
      <polyline points={line.map(view.sample).join(' ')} />
      {(['incoming', 'outgoing'] as const).map(control => {
        const offset = knot[control];
        if (!offset) return null;
        const end = view.screen({ x: knot.x + offset.x, z: knot.z + offset.z });
        return <g key={control}>
          <line x1={anchor.x} y1={anchor.y} x2={end.x} y2={end.y} />
          <circle aria-label={control + ' handle'} cx={end.x} cy={end.y} r={5} className={styles.handle}
            onPointerDown={e => begin(e, active, control)} />
        </g>;
      })}
      {points.map((p, i) => {
        const pos = view.screen(p);
        return <circle key={i} aria-label={'Knot ' + (i + 1)} cx={pos.x} cy={pos.y} r={i === active ? 6 : 5}
          className={i === active ? styles.selected : undefined} onPointerDown={e => begin(e, i, 'anchor')} />;
      })}
    </svg>
    <div className={styles.toolbar}>
      <button type="button" disabled={readOnly || full} aria-pressed={adding}
        onClick={() => { cancel(); setAdding(!adding); }}>{adding ? 'Cancel' : 'Add'}</button>
      <button type="button" disabled={readOnly || full || adding}
        onClick={() => update(insertKnot(outline, active), active + 1)}>Split</button>
      <button type="button" disabled={readOnly || adding}
        onClick={() => update(toggleCurve(outline, active), active)}>{knot.outgoing ? 'Straighten' : 'Curve'}</button>
      <button type="button" disabled={readOnly || adding || active === 0}
        onClick={() => update([...outline.slice(active), ...outline.slice(0, active)], 0)}>Set seam</button>
      <button type="button" disabled={readOnly || minimum || adding} onClick={remove}>Delete</button>
    </div>
    <small>{adding ? 'Click to insert after the selected knot.' : 'Position and handle offsets in metres'}</small>
    {fields('anchor', 'Position')}
    {fields('incoming', 'Incoming')}
    {fields('outgoing', 'Outgoing')}
    {issue && <small id={errorId} role="alert">{issue}</small>}
  </div>;
}
