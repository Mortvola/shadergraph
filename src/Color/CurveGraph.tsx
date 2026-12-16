import React from 'react';
import { observer } from 'mobx-react-lite';
import { comparer } from 'mobx';
import type { PSCurvePoint } from '../Renderer/ParticleSystem/Types';
import type PSCurve from '../Renderer/Properties/PSCurve';
import type { CurveEditorProps } from './CurveEditor';
import styles from './CurveEditor.module.scss';

type Handle = 'key' | 'leftCtrl' | 'rightCtrl';
type Point = { x: number; y: number };
type Drag = {
  pointer: number;
  graph: SVGSVGElement;
  curve: PSCurve;
  original: PSCurvePoint[];
  point: PSCurvePoint;
  handle: Handle;
  override: boolean;
  history: CurveEditorProps['history'];
  commit?: () => void;
  local: boolean;
};

const width = 360;
const height = 232;
const coords = ({ x, y }: Point) => [x * width, (1 - y) * height] as const;
const offset = (p: Point, delta: Point) => ({ x: p.x + delta.x, y: p.y + delta.y });
const clamp = (n: number) => Math.max(0, Math.min(1, n));

function path(points: PSCurvePoint[], reverse = false) {
  const ordered = reverse ? [...points].reverse() : points;
  let d = (reverse ? 'L' : 'M') + coords(ordered[0]);
  for (let i = 1; i < ordered.length; i++) {
    const a = ordered[i - 1];
    const b = ordered[i];
    const out = offset(a, reverse ? a.leftCtrl : a.rightCtrl);
    const into = offset(b, reverse ? b.rightCtrl : b.leftCtrl);
    // The particle sampler interpolates time linearly within each segment.
    // Keep the authored handle positions but plot the actual sampled band.
    const third = (b.x - a.x) / 3;
    d += ` C${coords({ x: a.x + third, y: out.y })} ${coords({ x: b.x - third, y: into.y })} ${coords(b)}`;
  }
  return d;
}

function movePoint(point: PSCurvePoint, handle: Handle, x: number, y: number): PSCurvePoint {
  if (handle === 'key') return { ...point, x, y };
  const opposite = handle === 'leftCtrl' ? 'rightCtrl' : 'leftCtrl';
  const dx = handle === 'leftCtrl' ? Math.min(0, x - point.x) : Math.max(0, x - point.x);
  const dy = y - point.y;
  const length = Math.hypot(dx, dy);
  const scale = length ? -Math.hypot(point[opposite].x, point[opposite].y) / length : 0;
  return {
    ...point, [handle]: { x: dx, y: dy },
    [opposite]: length ? { x: dx * scale, y: dy * scale } : point[opposite],
  };
}

const CurveGraph = observer(function CurveGraph({
  value, secondCurve, history, onCurveCommit, disabled, isOverride,
}: CurveEditorProps) {
  const [front, setFront] = React.useState(0);
  const drag = React.useRef<Drag>();

  const finish = React.useCallback((commit: boolean, pointer?: number) => {
    const active = drag.current;
    if (!active || (pointer !== undefined && pointer !== active.pointer)) return;
    drag.current = undefined;
    const { graph, curve, original, history } = active;
    if (graph.hasPointerCapture(active.pointer)) graph.releasePointerCapture(active.pointer);
    if (history) {
      if (commit) history.commit();
      else history.cancel();
    } else if (!comparer.structural(original, curve.points)) {
      // Axis and burst editors still own their respective descriptor commits.
      if (!commit) curve.setPoints(original, active.override, false);
      else if (active.commit) active.commit();
      else curve.setPoints(curve.points.slice(), active.local, true);
    }
  }, []);

  React.useLayoutEffect(() => () => finish(false), [value, secondCurve, disabled, finish]);

  function start(event: React.PointerEvent<SVGCircleElement>, curve: PSCurve, index: number,
    point: PSCurvePoint, handle: Handle) {
    if (disabled || drag.current || event.button !== 0) return;
    const graph = event.currentTarget.ownerSVGElement!;
    // Finish any focused range input before taking the gesture snapshot.
    event.preventDefault();
    graph.focus({ preventScroll: true });
    if (history && !history.begin()) return;
    graph.setPointerCapture(event.pointerId);
    setFront(index);
    drag.current = {
      graph, pointer: event.pointerId, curve, original: curve.toDescriptor().points, point, handle,
      history, override: curve.parent?.override ?? false, local: isOverride, commit: onCurveCommit,
    };
  }

  function move(event: React.PointerEvent<SVGSVGElement>) {
    const active = drag.current;
    if (!active || disabled || event.pointerId !== active.pointer) return;
    const matrix = active.graph.getScreenCTM();
    if (!matrix) return;
    const pos = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const { curve, point, handle, override } = active;
    const index = curve.points.findIndex(p => p.id === point.id);
    if (index < 0) return;
    const next = movePoint(point, handle, clamp(pos.x / width), clamp(1 - pos.y / height));
    curve.updatePoint(index, next, override, false);
    if (active.history && !active.history.previewApplied()) finish(false);
  }

  const curves = secondCurve ? [value, secondCurve] : [value];
  const order = secondCurve ? [1 - front, front] : [0];
  const paths = curves.map(curve => path(curve.points));
  const colors = ['#1466b8', '#c24b16'];

  function handles(index: number, point: PSCurvePoint, i: number) {
    const curve = curves[index];
    const [x, y] = coords(point);
    function handle(kind: Handle) {
      const key = kind === 'key';
      const [cx, cy] = coords(key ? point : offset(point, point[kind]));
      return <g key={kind}>
        {!key && <line x1={x} y1={y} x2={cx} y2={cy} stroke="currentColor" strokeDasharray="3 2" />}
        <circle cx={cx} cy={cy} r={key ? 5 : 3.5} fill={key ? 'currentColor' : 'white'}
          stroke={key ? 'white' : 'currentColor'} strokeWidth="1.6" />
        <circle cx={cx} cy={cy} r={key ? 9 : 7} fill="transparent" className={styles.hit}
          aria-label={`Curve ${index + 1} ${kind} ${i + 1}`}
          onPointerDown={event => start(event, curve, index, point, kind)} />
      </g>;
    }
    return <g key={point.id}>
      {i > 0 && handle('leftCtrl')}
      {i < curve.points.length - 1 && handle('rightCtrl')}
      {handle('key')}
    </g>;
  }

  return <div className={styles.graph}>
    {secondCurve && <div className={styles.legend}>
      {colors.map((color, i) => <button key={color} type="button" style={{ color }}
        disabled={disabled} aria-pressed={front === i} onClick={() => setFront(i)}>
        Curve {i + 1}
      </button>)}
      <span>Choose a curve to reach overlapping keys</span>
    </div>}
    <svg viewBox={`-12 -12 ${width + 24} ${height + 24}`} tabIndex={0}
      aria-label="Curve graph" aria-disabled={disabled}
      onPointerMove={move} onPointerUp={e => finish(true, e.pointerId)}
      onPointerCancel={e => finish(false, e.pointerId)} onLostPointerCapture={e => finish(false, e.pointerId)}
      onKeyDown={e => {
        if (e.key === 'Escape' && drag.current) {
          e.stopPropagation();
          finish(false);
        }
      }}>
      <rect width={width} height={height} fill="#f8fafc" stroke="#b8c5d3" />
      {[0.25, 0.5, 0.75].map(t => <path key={t} stroke="#dce4ed"
        d={`M0 ${height * t}h${width} M${width * t} 0v${height}`} />)}
      {secondCurve && <path fill="#647dba" fillOpacity=".18" fillRule="evenodd"
        d={paths[0] + path(secondCurve.points, true) + 'Z'} />}
      {order.map(i => <path key={i} d={paths[i]} stroke={colors[i]} fill="none"
        strokeWidth={i === front ? 2.5 : 4} strokeDasharray={i ? '7 4' : undefined} />)}
      {order.map(i => <g key={i} color={colors[i]}>
        {curves[i].points.map((p, j) => handles(i, p, j))}
      </g>)}
    </svg>
  </div>;
});

export default CurveGraph;
