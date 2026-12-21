import React from 'react';
import { observer } from 'mobx-react-lite';
import { maxSectionPoints, type SectionPoint, type SweepSection } from '../Renderer/Drawables/Shapes/SweepDefinition';
import { meshEditError } from '../Properties/Editing';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { meshFields } from './Fields/ComponentFields';
import { useFieldControl } from './Fields/Controls';
import NumberInput from './NumberInput';
import styles from './OutlineEditor.module.scss';
import inspector from './Inspector.module.scss';

type Drag = {
  svg: SVGSVGElement; id: number; index: number; point: SectionPoint; start: DOMPoint; scale: number;
};

function cursor(svg: SVGSVGElement, event: React.PointerEvent) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
}

function release(drag: React.MutableRefObject<Drag | undefined>) {
  const pointer = drag.current;
  drag.current = undefined;
  if (pointer?.svg.hasPointerCapture(pointer.id)) pointer.svg.releasePointerCapture(pointer.id);
}

export default observer(function Section({ owner, node }: { owner: MeshProps; node: SceneNode }) {
  const { field, label, id } = useFieldControl({ owner, node, spec: meshFields.section });
  const [expanded, setExpanded] = React.useState(true);
  const [selected, select] = React.useState(0);
  const [issue, setIssue] = React.useState('');
  const drag = React.useRef<Drag>();
  const points = field.value;
  const last = points.length - 1;
  const active = Math.min(selected, last);
  const point = points[active];
  const interior = active > 0 && active < last;
  const height = owner.geometry.height.get();
  const scale = drag.current?.scale ?? 142 / Math.max(height, ...points.map(p => p.inset));
  const x = (p: SectionPoint) => 250 - scale * p.inset;
  const y = (p: SectionPoint) => 160 - scale * height * p.level;
  const locked = field.readOnly;

  React.useLayoutEffect(() => {
    select(0);
    setIssue('');
    const blur = () => { if (drag.current) field.cancel(); };
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('blur', blur);
      release(drag);
      field.cancel();
    };
  }, [field, locked]);

  function begin() {
    setIssue('');
    return field.begin(() => {
      release(drag);
      setIssue('');
    });
  }
  function reject(message: string) {
    field.invalidate();
    setIssue(message);
  }
  function preview(i: number, change: Partial<SectionPoint>) {
    const next = points.slice();
    next[i] = { ...next[i], ...change };
    if (field.preview(next)) setIssue('');
    else reject(meshEditError(owner, 'section', next) ?? 'Unable to edit section.');
  }
  function replace(next: SweepSection, index: number) {
    const error = meshEditError(owner, 'section', next);
    if (error) return setIssue(error);
    field.set(next);
    select(index);
    setIssue('');
  }
  function insert() {
    const i = Math.min(active, last - 1);
    const a = points[i], b = points[i + 1];
    const next = points.slice();
    next.splice(i + 1, 0, { level: (a.level + b.level) / 2, inset: (a.inset + b.inset) / 2, sharp: false });
    replace(next, i + 1);
  }
  function number(key: 'level' | 'inset', name: string) {
    const factor = key === 'level' ? height : 1;
    return <label>{name}
      <NumberInput ariaLabel={'Section ' + name} value={point[key] * factor}
        readOnly={locked || (key === 'level' && !interior)} ariaInvalid={!!issue}
        onFocus={begin} onEditEnd={field.commit} onEditCancel={field.cancel}
        onInvalidInput={() => reject('Enter a finite distance in metres.')}
        onChange={value => preview(active, { [key]: value / factor })} />
    </label>;
  }

  return <>
    <div className={inspector.meshRow}>{label}
      <button type="button" id={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Hide' : 'Edit'} · {points.length} points
      </button>
    </div>
    {expanded && <div className={styles.editor} key={field.key}>
      <div className={styles.toolbar}>
        <button type="button" aria-label="Previous section point" disabled={!active}
          onClick={() => select(active - 1)}>‹</button>
        <span>Point {active + 1} of {points.length}</span>
        <button type="button" aria-label="Next section point" disabled={active === last}
          onClick={() => select(active + 1)}>›</button>
        <span>{height} m</span>
      </div>
      <svg viewBox="0 0 320 178" tabIndex={0} aria-label="Sweep section"
        onKeyDown={event => {
          if (event.key === 'Escape') { event.stopPropagation(); field.cancel(); }
        }}
        onPointerMove={event => {
          const d = drag.current;
          if (!d || event.pointerId !== d.id) return;
          const p = cursor(d.svg, event);
          const inset = Math.max(0, d.point.inset + (d.start.x - p.x) / d.scale);
          const level = d.index === 0 || d.index === last ? d.point.level
            : d.point.level + (d.start.y - p.y) / (d.scale * height);
          preview(d.index, { inset, level });
        }}
        onPointerUp={event => { if (event.pointerId === drag.current?.id) field.commit(); }}
        onLostPointerCapture={event => { if (event.pointerId === drag.current?.id) field.cancel(); }}
        onPointerCancel={event => { if (event.pointerId === drag.current?.id) field.cancel(); }}>
        <text x={12} y={18}>+Y ↑</text><text x={12} y={158}>← Inset</text>
        <path className={styles.axes} d="M250 4V174" />
        <polyline points={points.map(p => x(p) + ',' + y(p)).join(' ')} />
        {points.map((p, i) => <circle key={i} aria-label={'Section point ' + (i + 1)}
          cx={x(p)} cy={y(p)} r={i === active ? 6 : 5}
          className={i === active ? styles.selected : p.sharp ? styles.handle : undefined}
          onPointerDown={event => {
            if (drag.current || event.button !== 0) return;
            const svg = event.currentTarget.ownerSVGElement!;
            svg.focus();
            select(i);
            if (locked || !begin()) return;
            svg.setPointerCapture(event.pointerId);
            drag.current = { svg, id: event.pointerId, index: i, point: p, start: cursor(svg, event), scale };
          }} />)}
      </svg>
      <div className={styles.toolbar}>
        <button type="button" disabled={locked || points.length >= maxSectionPoints} onClick={insert}>Insert</button>
        <button type="button" disabled={locked || !interior}
          onClick={() => replace(points.filter((_, i) => i !== active), active - 1)}>Remove</button>
        <label><input type="checkbox" aria-label="Sharp section point" checked={point.sharp}
          disabled={locked || !interior} onChange={() => replace(points.map((p, i) =>
            i === active ? { ...p, sharp: !p.sharp } : p), active)} /> Sharp</label>
      </div>
      <div className={styles.fields}>
        <span>Metres</span>{number('inset', 'Inset')}{number('level', 'Y')}
      </div>
      {issue && <small role="alert">{issue}</small>}
    </div>}
  </>;
});
