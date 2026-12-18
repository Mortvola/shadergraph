import React from 'react';
import { observer } from 'mobx-react-lite';
import { ArrowDown, ArrowUp, Minus, Plus } from 'lucide-react';
import { meshEditError } from '../Properties/Editing';
import { maxProfilePoints, type LatheProfile as Profile } from '../Renderer/Drawables/Shapes/LatheDefinition';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type SceneNode from '../Scene/Types/SceneNode';
import NumberInput from './NumberInput';
import type { useInspectorField } from './Fields/Binding';
import { meshFields } from './Fields/ComponentFields';
import { useFieldControl } from './Fields/Controls';
import styles from './Inspector.module.scss';

function pointAfter(profile: Profile, index: number) {
  const { radius, height } = profile[index];
  const next = profile[index + 1];
  if (next) {
    return {
      radius: radius + (next.radius - radius) / 2,
      height: height + (next.height - height) / 2,
      sharp: false,
    };
  }
  // A horizontal ledge can end the profile. Find the last nonzero rise.
  let previous = index - 1;
  while (previous > 0 && profile[previous].height === height) previous--;
  return { radius, height: height + (height - profile[previous].height), sharp: false };
}

type ProfileError = { key: number; reason: string; profile?: Profile };
type CoordinateProps = {
  owner: MeshProps;
  field: ReturnType<typeof useInspectorField<MeshProps, Profile>>;
  index: number;
  name: 'radius' | 'height';
  value: number;
  readOnly: boolean;
  setError: (error?: ProfileError) => void;
};

// The property replaces all point records on preview. Pass primitive coordinates
// so an edit doesn't refresh every NumberInput in a long profile.
const Coordinate = React.memo(function Coordinate({
  owner, field, index, name, value, readOnly, setError,
}: CoordinateProps) {
  const invalid = React.useRef(false);
  const reject = (reason: string) => {
    invalid.current = true;
    field.invalidate();
    setError({ key: field.key, reason });
  };
  return <td>
    <NumberInput ariaLabel={(name === 'radius' ? 'Radius ' : 'Height ') + (index + 1)}
      value={value} readOnly={readOnly} onFocus={field.begin}
      onInvalidInput={() => reject('Point ' + (index + 1) + ' needs a finite ' + name + '.')}
      onChange={number => {
        if (!field.previewing && !field.begin()) return;
        const current = field.value;
        const same = current[index][name] === number;
        if (same && !invalid.current) return;
        // A correction can match the last valid preview and still need validation.
        const next = same ? current : current.map((point, i) =>
          i === index ? { ...point, [name]: number } : point);
        if (!field.preview(next)) return reject(meshEditError(owner, 'profile', next) ?? 'Cannot edit this point.');
        invalid.current = false;
        setError(undefined);
      }}
      onEditCancel={field.cancel}
      onEditEnd={() => {
        field.commit();
        invalid.current = false;
        setError(undefined);
      }} />
  </td>;
});

export default observer(function LatheProfile({ owner, node }: { owner: MeshProps; node: SceneNode }) {
  const { field, id, label } = useFieldControl({ owner, node, spec: meshFields.profile });
  const profile = field.value;
  const panelId = id + '-points';
  const [expanded, setExpanded] = React.useState(true);
  const [selection, select] = React.useState({ key: field.key, index: 0 });
  const [error, setError] = React.useState<ProfileError>();
  const readOnly = field.readOnly;
  const coordinate = { owner, field, readOnly, setError };
  const last = profile.length - 1;
  const selected = selection.key === field.key ? Math.min(selection.index, last) : 0;

  const body = React.useRef<HTMLTableSectionElement>(null);
  const scrollSelection = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!scrollSelection.current) return;
    scrollSelection.current = false;
    body.current?.rows[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selection]);

  function editPoints(action: 'insert' | 'remove' | 'up' | 'down') {
    if (field.readOnly) return;
    const next = [...field.value];
    let index = selected;
    if (action === 'insert') {
      const point = pointAfter(next, index);
      index++;
      next.splice(index, 0, point);
    } else if (action === 'remove') {
      next.splice(index, 1);
      index = Math.min(index, next.length - 1);
    } else {
      const destination = index + (action === 'up' ? -1 : 1);
      [next[index], next[destination]] = [next[destination], next[index]];
      index = destination;
    }
    const reason = meshEditError(owner, 'profile', next);
    if (reason) {
      setError({ key: field.key, profile: field.value, reason });
      return;
    }
    setError(undefined);
    field.set(next);
    scrollSelection.current = true;
    select({ key: field.key, index });
  }

  return <>
    <div className={styles.meshRow}>
      {label}
      <button id={id} type="button" aria-expanded={expanded} aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true">{expanded ? '▾' : '▸'}</span> {profile.length} points
      </button>
    </div>
    <div id={panelId} hidden={!expanded}>
      <div className={styles.profileScroll}>
        <table aria-label="Lathe profile">
          <thead><tr>
            <th scope="col">#</th><th scope="col">Radius</th><th scope="col">Height</th><th scope="col">Sharp</th>
          </tr></thead>
          <tbody ref={body} key={field.key}>
            {profile.map(({ radius, height, sharp }, index) =>
              <tr key={index} aria-selected={selected === index} tabIndex={selected === index ? 0 : -1}
                onFocus={() => {
                  setError(undefined);
                  select({ key: field.key, index });
                }}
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
                <Coordinate {...coordinate} index={index} name="radius" value={radius} />
                <Coordinate {...coordinate} index={index} name="height" value={height} />
                <td>{index === 0 || index === last ? '—' :
                  <input type="checkbox" aria-label={'Sharp ' + (index + 1)} checked={sharp}
                    disabled={readOnly} onChange={event => {
                      const checked = event.currentTarget.checked;
                      field.set(field.value.map((point, i) => i === index ? { ...point, sharp: checked } : point));
                    }} />}</td>
              </tr>)}
          </tbody>
        </table>
      </div>
      <div className={styles.profileActions} role="group" aria-label="Profile points">
        <button type="button" aria-label="Insert point" title="Insert after selected point"
          disabled={readOnly || profile.length >= maxProfilePoints} onClick={() => editPoints('insert')}>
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
      {error?.key === field.key && (!error.profile || error.profile === profile) &&
        <small role="alert">{error.reason}</small>}
    </div>
  </>;
});
