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
  invalid: boolean;
};

// Keep unchanged inputs stable when a preview replaces all point records.
const Coordinate = React.memo(function Coordinate({
  editor, index, name, value, readOnly, invalid,
}: CoordinateProps) {
  return <td>
    <NumberInput ariaLabel={(name === 'radius' ? 'Radius ' : 'Height ') + (index + 1)}
      value={value} readOnly={readOnly} ariaInvalid={invalid || typeof value === 'string'}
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
  const previousRow = React.useRef(selected);
  React.useLayoutEffect(() => {
    if (expanded && previousRow.current !== selected) {
      body.current?.rows[selected]?.scrollIntoView({ block: 'nearest' });
    }
    previousRow.current = selected;
  }, [selected, expanded]);

  const drafting = !!draft;
  React.useEffect(() => {
    if (!drafting) return;
    const away = (event: Event) => {
      if (editor.draft?.issue && event.target instanceof Node && !panel.current?.contains(event.target)) {
        editor.cancel();
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      editor.cancel();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('focusin', away, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('focusin', away, true);
      document.removeEventListener('keydown', escape, true);
      // A scene command can close a draft with a number still focused.
      // Release it after React has restored focus for this render.
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && panel.current?.contains(active)) active.blur();
    };
  }, [drafting, editor]);

  function invalid(index: number, name: 'radius' | 'height') {
    return !!issue && (issue.first === index || issue.last === index)
      && (!issue.coordinate || issue.coordinate === name);
  }

  return <>
    <div className={styles.meshRow}>
      {label}
      <button id={id} type="button" aria-expanded={expanded} aria-controls={panelId}
        onClick={() => { editor.cancel(); setExpanded(!expanded); }}>
        <span aria-hidden="true">{expanded ? '▾' : '▸'}</span> {profile.length} points
      </button>
    </div>
    <div ref={panel} id={panelId} hidden={!expanded}>
      <div className={styles.profileScroll}>
        <table aria-label="Lathe profile">
          <thead><tr>
            <th scope="col">#</th><th scope="col">Radius</th><th scope="col">Height</th><th scope="col">Sharp</th>
          </tr></thead>
          <tbody ref={body} key={field.key}>
            {profile.map(({ radius, height, sharp }, index) =>
              <tr key={index} aria-selected={selected === index} tabIndex={selected === index ? 0 : -1}
                onFocus={() => editor.select(index)}
                onClick={event => {
                  if (!(event.target instanceof HTMLInputElement)) event.currentTarget.focus();
                }}
                onKeyDown={event => {
                  if (event.target !== event.currentTarget) return;
                  const next = event.key === 'ArrowUp' ? Math.max(0, index - 1)
                    : event.key === 'ArrowDown' ? Math.min(last, index + 1)
                    : event.key === 'Home' ? 0 : event.key === 'End' ? last : undefined;
                  if (next === undefined) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const row = event.currentTarget.closest('tbody')?.rows[next];
                  row?.focus({ preventScroll: true });
                  row?.scrollIntoView({ block: 'nearest' });
                }}>
                <th scope="row">{index + 1}</th>
                <Coordinate editor={editor} readOnly={readOnly} index={index} name="radius"
                  value={radius} invalid={invalid(index, 'radius')} />
                <Coordinate editor={editor} readOnly={readOnly} index={index} name="height"
                  value={height} invalid={invalid(index, 'height')} />
                <td>{index === 0 || index === last ? '—' :
                  <input type="checkbox" aria-label={'Sharp ' + (index + 1)} checked={sharp}
                    disabled={readOnly} onChange={event => editor.sharp(index, event.currentTarget.checked)} />}</td>
              </tr>)}
          </tbody>
        </table>
      </div>
      <div className={styles.profileActions} role="group" aria-label="Profile points">
        <button type="button" aria-label="Insert point" title="Insert after selected point"
          disabled={readOnly || !editor.canInsert || profile.length >= maxProfilePoints}
          onClick={() => editPoints('insert')}>
          <Plus size={16} />
        </button>
        <button type="button" aria-label="Remove point" title="Remove selected point"
          disabled={readOnly || profile.length <= 2} onClick={() => editPoints('remove')}>
          <Minus size={16} />
        </button>
        <button type="button" aria-label="Move point up" title="Move selected point up"
          disabled={readOnly || selected === 0} onClick={() => editPoints('up')}>
          <ArrowUp size={16} />
        </button>
        <button type="button" aria-label="Move point down" title="Move selected point down"
          disabled={readOnly || selected === last} onClick={() => editPoints('down')}>
          <ArrowDown size={16} />
        </button>
      </div>
      {draft && <div className={styles.profileDraft}>
        {issue ? <small role="alert">{issue.reason}</small> : <small role="status">Profile ready to save.</small>}
        <button type="button" onClick={editor.cancel}>Cancel</button>
        <button type="button" disabled={readOnly || !!issue} onClick={editor.done}>Done</button>
      </div>}
    </div>
  </>;
});
