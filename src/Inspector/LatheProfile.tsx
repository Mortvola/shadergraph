import React from 'react';
import { observer } from 'mobx-react-lite';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { meshFields } from './Fields/ComponentFields';
import { useFieldControl } from './Fields/Controls';
import styles from './Inspector.module.scss';

export default observer(function LatheProfile({ owner, node }: { owner: MeshProps; node: SceneNode }) {
  const { field, id, label } = useFieldControl({ owner, node, spec: meshFields.profile });
  const profile = field.value;
  const panelId = id + '-points';
  const [expanded, setExpanded] = React.useState(true);
  const [selection, select] = React.useState({ key: field.key, index: 0 });
  const last = profile.length - 1;
  const selected = selection.key === field.key ? Math.min(selection.index, last) : 0;

  return <>
    <div className={styles.meshRow}>
      {label}
      <button id={id} type="button" aria-expanded={expanded} aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true">{expanded ? '▾' : '▸'}</span> {profile.length} points
      </button>
    </div>
    <div id={panelId} hidden={!expanded} className={styles.profileScroll}>
      <table aria-label="Lathe profile">
        <thead><tr>
          <th scope="col">#</th><th scope="col">Radius</th><th scope="col">Height</th><th scope="col">Sharp</th>
        </tr></thead>
        <tbody>
          {profile.map(({ radius, height, sharp }, index) =>
            <tr key={index} aria-selected={selected === index} tabIndex={selected === index ? 0 : -1}
              onFocus={() => select({ key: field.key, index })}
              onClick={event => event.currentTarget.focus()}
              onKeyDown={event => {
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
              <td title={String(radius)}>{radius}</td>
              <td title={String(height)}>{height}</td>
              <td>{index === 0 || index === last ? '—' : sharp ? 'Yes' : 'No'}</td>
            </tr>)}
        </tbody>
      </table>
    </div>
  </>;
});
