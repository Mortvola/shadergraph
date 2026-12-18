import React from 'react';
import { observer } from 'mobx-react-lite';
import { ArrowDown, ArrowUp, Minus, Plus } from 'lucide-react';
import { maxProfilePoints } from '../Renderer/Drawables/Shapes/LatheDefinition';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type SceneNode from '../Scene/Types/SceneNode';
import NumberInput from './NumberInput';
import { createProfileEditor } from './LatheProfileEditor';
import { meshFields } from './Fields/ComponentFields';
import { useFieldControl } from './Fields/Controls';
import styles from './Inspector.module.scss';

type CoordinateProps = {
  editor: ReturnType<typeof createProfileEditor>;
  index: number;
  name: 'radius' | 'height';
  value: number | string;
  readOnly: boolean;
  errorId?: string;
  selected: boolean;
};

// Keep unchanged inputs stable when a preview replaces all point records.
const Coordinate = React.memo(function Coordinate({
  editor, index, name, value, readOnly, errorId, selected,
}: CoordinateProps) {
  return <td>
    <NumberInput ariaLabel={(name === 'radius' ? 'Radius ' : 'Height ') + (index + 1)}
      value={value} readOnly={readOnly} tabIndex={selected ? 0 : -1}
      ariaInvalid={!!errorId || typeof value === 'string'} ariaDescribedBy={errorId}
      onFocus={editor.begin} onChange={number => editor.change(index, name, number)}
      onInvalidInput={text => editor.change(index, name, text)}
      onEditCancel={editor.cancel} onEditEnd={editor.end} />
  </td>;
});

export default observer(function LatheProfile({ owner, node }: { owner: MeshProps; node: SceneNode }) {
  const { field, id, label } = useFieldControl({ owner, node, spec: meshFields.profile });
  const editor = React.useMemo(() => createProfileEditor(owner, field), [owner, field]);
  const { points: profile, selected, draft, editPoints } = editor;
  const issue = draft?.issue;
  const panelId = id + '-points';
  const [expanded, setExpanded] = React.useState(true);
  const readOnly = field.readOnly;
  const last = profile.length - 1;
  const panel = React.useRef<HTMLDivElement>(null);
  const body = React.useRef<HTMLTableSectionElement>(null);
  const errorId = id + '-error';
  const [focusRequest, focusSelection] = React.useReducer(count => count + 1, 0);
  const previous = React.useRef({ selected, expanded, focusRequest, editor });
  const focusedRow = React.useRef<HTMLTableRowElement | null>(null);
  React.useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = { selected, expanded, focusRequest, editor };
    if (!expanded || prior.editor !== editor) {
      focusedRow.current = null;
      return;
    }
    const row = body.current?.rows[selected];
    // History can remove the focused row. Never take focus from an external control.
    const removed = focusedRow.current && !focusedRow.current.isConnected && document.activeElement === document.body;
    const requested = focusRequest !== prior.focusRequest;
    if (requested || removed) row?.focus({ preventScroll: true });
    if (requested || removed || !prior.expanded || selected !== prior.selected) {
      row?.scrollIntoView({ block: 'nearest' });
    }
  }, [selected, expanded, profile.length, focusRequest, editor]);

  function operate(operation: Parameters<typeof editPoints>[0]) {
    editPoints(operation);
    focusSelection();
  }

  const drafting = !!draft;
  React.useEffect(() => {
    if (!drafting) return;
    const away = (event: Event) => {
      if (editor.draft?.issue && event.target instanceof Node && !panel.current?.contains(event.target)) {
        editor.cancel();
      }
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('focusin', away, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('focusin', away, true);
      // A history command may close a draft without first blurring its input.
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && panel.current?.contains(active)) {
        body.current?.rows[editor.selected]?.focus({ preventScroll: true });
      }
    };
  }, [drafting, editor]);

  function panelKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    if (event.key === 'Escape' && drafting) {
      event.preventDefault();
      event.stopPropagation();
      editor.cancel();
      focusSelection();
    } else if (event.target instanceof HTMLInputElement && event.target.type === 'text'
      && (event.key === 'Enter' || event.key === 'Escape')) {
      // NumberInput owns commit/cancel and blur. Restore the row after it finishes.
      focusSelection();
    }
  }

  function description(index: number, name: 'radius' | 'height') {
    return !!issue && (issue.first === index || issue.last === index)
      && (!issue.coordinate || issue.coordinate === name) ? errorId : undefined;
  }

  return <>
    <div className={styles.meshRow}>
      {label}
      <button id={id} type="button" aria-expanded={expanded} aria-controls={panelId}
        onClick={() => { editor.cancel(); setExpanded(!expanded); }}>
        <span aria-hidden="true">{expanded ? '▾' : '▸'}</span> {profile.length} points
      </button>
    </div>
    <div ref={panel} id={panelId} hidden={!expanded} className={styles.profilePanel}
      onKeyDownCapture={panelKey}>
      <span className={styles.profileAnnouncement} role="status" aria-atomic="true">
        Point {selected + 1} of {profile.length} selected
      </span>
      <div className={styles.profileScroll}>
        <table aria-label="Lathe profile">
          <thead><tr>
            <th scope="col">#</th><th scope="col">Radius</th><th scope="col">Height</th><th scope="col">Sharp</th>
          </tr></thead>
          <tbody ref={body} key={field.key}>
            {profile.map(({ radius, height, sharp }, index) =>
              <tr key={index} aria-selected={selected === index} tabIndex={selected === index ? 0 : -1}
                onFocus={event => {
                  focusedRow.current = event.currentTarget;
                  editor.select(index);
                }}
                onBlur={event => {
                  if (event.relatedTarget) focusedRow.current = null;
                }}
                onClick={event => {
                  if (!(event.target instanceof HTMLInputElement)) event.currentTarget.focus();
                }}
                onKeyDown={event => {
                  if (event.target !== event.currentTarget || event.nativeEvent.isComposing) return;
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.querySelector('input')?.focus();
                    return;
                  }
                  const next = event.key === 'ArrowUp' ? Math.max(0, index - 1)
                    : event.key === 'ArrowDown' ? Math.min(last, index + 1)
                    : event.key === 'Home' ? 0 : event.key === 'End' ? last : undefined;
                  if (next === undefined) return;
                  event.preventDefault();
                  event.stopPropagation();
                  body.current?.rows[next]?.focus({ preventScroll: true });
                }}>
                <th scope="row">{index + 1}</th>
                <Coordinate editor={editor} readOnly={readOnly} index={index} name="radius"
                  value={radius} selected={selected === index} errorId={description(index, 'radius')} />
                <Coordinate editor={editor} readOnly={readOnly} index={index} name="height"
                  value={height} selected={selected === index} errorId={description(index, 'height')} />
                <td>{index === 0 || index === last ? '—' :
                  <input type="checkbox" aria-label={'Sharp ' + (index + 1)} checked={sharp}
                    tabIndex={index === selected ? 0 : -1} disabled={readOnly}
                    onChange={event => editor.sharp(index, event.currentTarget.checked)} />}</td>
              </tr>)}
          </tbody>
        </table>
      </div>
      <div className={styles.profileActions} role="group" aria-label="Profile points">
        <button type="button" aria-label="Insert point" title="Insert after selected point"
          disabled={readOnly || !editor.canInsert || profile.length >= maxProfilePoints}
          onClick={() => operate('insert')}>
          <Plus size={16} />
        </button>
        <button type="button" aria-label="Remove point" title="Remove selected point"
          disabled={readOnly || profile.length <= 2} onClick={() => operate('remove')}>
          <Minus size={16} />
        </button>
        <button type="button" aria-label="Move point up" title="Move selected point up"
          disabled={readOnly || selected === 0} onClick={() => operate('up')}>
          <ArrowUp size={16} />
        </button>
        <button type="button" aria-label="Move point down" title="Move selected point down"
          disabled={readOnly || selected === last} onClick={() => operate('down')}>
          <ArrowDown size={16} />
        </button>
      </div>
      {draft && <div className={styles.profileDraft}>
        {issue ? <small id={errorId} role="alert">{issue.reason}</small>
          : <small role="status">Profile ready to save.</small>}
        <button type="button" onClick={() => { editor.cancel(); focusSelection(); }}>Cancel</button>
        <button type="button" disabled={readOnly || !!issue}
          onClick={() => { editor.done(); focusSelection(); }}>Done</button>
      </div>}
    </div>
  </>;
});
