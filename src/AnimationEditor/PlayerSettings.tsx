import React from 'react';
import { observer } from 'mobx-react-lite';
import { playerFields } from '../Inspector/Fields/ComponentFields';
import { ChoiceField, useFieldControl } from '../Inspector/Fields/Controls';
import { useInspectorField } from '../Inspector/Fields/Binding';
import type AnimationPlayer from '../Animation/AnimationPlayer';
import type Playback from '../Animation/Playback';
import type SceneNode from '../Scene/Types/SceneNode';
import MachineEditor from './MachineEditor';
import type { Machine } from '../Animation/Machine';

type Props = {
  instance: boolean,
  assets: { id: number, name: string }[],
  node: SceneNode, player: AnimationPlayer, editable: boolean, playback?: Playback, clipId: number,
};

export const PlayerClipSelector = observer(function PlayerClipSelector({ node, player, children, value, onChange }:
  Pick<Props, 'node' | 'player'> & {
    children: React.ReactNode, value: number, onChange: React.ChangeEventHandler<HTMLSelectElement>,
  }) {
  const { label, id } = useFieldControl({ node, owner: player, spec: playerFields.clips });
  // Browsing samples is allowed even when assignment is disabled.
  return <div>{label}<select id={id} aria-label="Player clip" value={value} onChange={onChange}>
    {children}
  </select></div>;
});

export default observer(function PlayerSettings({ instance, assets, node, player, editable, playback, clipId }: Props) {
  const clips = player.clips.get();
  // Speed stays local until blur. Associate feedback with this exact placement.
  const [speedDraft, setSpeedDraft] = React.useState<number>();
  const speed = useFieldControl({ node, owner: player, spec: playerFields.speed }, speedDraft);
  const machineField = useInspectorField(node, playerFields.machine, player);
  const machine = machineField.value;
  const [editing, setEditing] = React.useState(false);
  function saveMachine(next?: Machine) {
    if (!editable || instance || machineField.readOnly) return;
    machineField.set(next);
    setEditing(false);
  }
  const current = playback?.active && !playback.solo ? playback.status(player) : undefined;
  const assigned = clips.some(entry => entry.clipId === clipId);
  return <>
    {!instance && <button disabled={!editable || (!assets.length && !machine)}
      title={assets.length ? 'Edit state machine' : 'Save a clip to create a state machine'}
      onClick={() => setEditing(true)}>{playerFields.machine.label}…</button>}
    {editing && editable && !instance && <MachineEditor selected={clipId} initial={machine} clips={assets}
      active={current?.pose?.state.id} save={saveMachine} close={() => setEditing(false)} />}
    {machine?.enabled && <small>Entry · {machine.states.find(state => state.id === machine.entry)?.name}</small>}
    <ChoiceField node={node} owner={player} spec={playerFields.autoplay} ariaLabel="Autoplay"
      displayed={player.effectiveAutoplay} disabled={!editable || !clips.length || machine?.enabled}
      empty={{ label: 'Off', value: null }}
      choices={clips.map(entry => ({ label: entry.alias, value: entry.alias }))} />
    <div>
      {speed.label}
      <span><input id={speed.id} key={speed.field.key + ':' + speed.field.value} type="number" aria-label="Player speed"
        defaultValue={speed.field.value} disabled={!editable || speed.field.readOnly} min={0} step="any"
        onChange={e => {
          const next = e.currentTarget.valueAsNumber;
          setSpeedDraft(next !== speed.field.value && playerFields.speed.definition.codec.accepts(next)
            ? speed.field.key : undefined);
        }}
        onKeyDown={e => {
          if (e.key === 'Escape') e.currentTarget.value = String(speed.field.value);
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
        }}
        onBlur={e => {
          setSpeedDraft(undefined);
          const next = e.currentTarget.valueAsNumber;
          if (editable && next !== speed.field.value && playerFields.speed.definition.codec.accepts(next)) {
            speed.field.set(next);
          } else e.currentTarget.value = String(speed.field.value);
        }} />{playerFields.speed.unit}</span>
    </div>
    {playback && !playback.solo && (machine?.enabled || clips.length > 0) && <>
      <button type="button" disabled={!machine?.enabled && !assigned && !current}
        onClick={() => playback.control(player, current?.playing ? 'pause' : 'play',
          current?.playing ? undefined : assigned ? clipId : current?.clipId ?? undefined)}>
        {current?.playing ? 'Pause player' : 'Play in scene'}
      </button>
      <button type="button" disabled={!current} onClick={() => playback.control(player, 'stop')}>Stop player</button>
      {current && <output>{current.pose?.state.name ?? clips.find(c => c.clipId === current.clipId)?.alias}
        {' · '}{current.time.toFixed(2)} s
        {current.pose && current.pose.weight < 1 && ' · Fade ' + Math.round(current.pose.weight * 100) + '%'}
      </output>}
      {current?.timeline && machine?.parameters.map(p => {
        const value = current.timeline!.parameters(current.elapsed).get(p.id);
        return <label key={p.id}>{p.name}
          <input key={value} type="number" step="any" defaultValue={value} title="Live parameter (session only)"
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            onBlur={e => {
              const next = e.currentTarget.valueAsNumber;
              if (!Number.isFinite(next)) e.currentTarget.value = String(value);
              else if (next !== value) playback.setParameter(player, p.name, next);
            }} />
        </label>;
      })}
    </>}
  </>;
});
