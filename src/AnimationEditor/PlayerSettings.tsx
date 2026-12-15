import React from 'react';
import { observer } from 'mobx-react-lite';
import Property from '../Inspector/Property';
import type AnimationPlayer from '../Animation/AnimationPlayer';
import type Playback from '../Animation/Playback';
import type SceneNode from '../Scene/Types/SceneNode';
import MachineEditor from './MachineEditor';
import type { Machine } from '../Animation/Machine';
import { playerProperties } from '../Properties/Components';
import { ComponentType } from '../Renderer/Types';

type Props = {
  instance: boolean,
  assets: { id: number, name: string }[],
  node: SceneNode, player: AnimationPlayer, editable: boolean, playback?: Playback, clipId: number,
};

const labels = { clips: 'Clips', autoplay: 'Autoplay', speed: 'Speed' };

export const PlayerProperty = observer(function PlayerProperty({ node, player, path, children }:
  Pick<Props, 'node' | 'player'> & { path: keyof typeof labels, children: React.ReactNode }) {
  return <div>
    <Property sceneNode={node} componentType={ComponentType.AnimationPlayer}
      label={labels[path]} propertyPath={path} property={player[path]}>
      {children}
    </Property>
  </div>;
});

export default observer(function PlayerSettings({ instance, assets, node, player, editable, playback, clipId }: Props) {
  const clips = player.clips.get();
  const autoplay = player.effectiveAutoplay;
  const speed = player.speed.get();
  const machine = player.machine.get();
  const [editing, setEditing] = React.useState(false);
  function saveMachine(next?: Machine) {
    if (!editable || instance) return;
    node.scene.setComponentProperty<Machine | undefined>(node, {
      componentType: ComponentType.AnimationPlayer, path: ['machine'], grouping: 'discrete', defaultValue: undefined,
      field: player.machine,
    }, next);
    setEditing(false);
  }
  function save(key: 'autoplay' | 'speed', value: number | string | null) {
    if (!editable || player[key].get() === value) return;
    if (instance) {
      void player.setOverride(node, key, value);
      return;
    }
    node.scene.setComponentProperty<number | string | null>(node, {
      componentType: ComponentType.AnimationPlayer, path: [key], grouping: 'discrete',
      field: player[key],
      defaultValue: playerProperties.fields[key].defaultValue,
    }, value);
  }
  const current = playback?.active && !playback.solo ? playback.status(player) : undefined;
  const assigned = clips.some(entry => entry.clipId === clipId);
  return <>
    {!instance && <button disabled={!editable || (!assets.length && !machine)}
      title={assets.length ? 'Edit state machine' : 'Save a clip to create a state machine'}
      onClick={() => setEditing(true)}>State machine…</button>}
    {editing && editable && !instance && <MachineEditor selected={clipId} initial={machine} clips={assets}
      active={current?.pose?.state.id} save={saveMachine} close={() => setEditing(false)} />}
    {machine?.enabled && <small>Entry · {machine.states.find(state => state.id === machine.entry)?.name}</small>}
    {(!machine?.enabled || player.autoplay.override) &&
      <PlayerProperty node={node} player={player} path="autoplay">
        <select aria-label="Autoplay" value={autoplay ?? ''} disabled={!editable || !clips.length || machine?.enabled}
          onChange={e => save('autoplay', e.target.value || null)}>
          <option value="">Off</option>
          {clips.map(entry => <option key={entry.alias} value={entry.alias}>{entry.alias}</option>)}
        </select>
      </PlayerProperty>}
    <PlayerProperty node={node} player={player} path="speed">
      <span><input key={speed} type="number" aria-label="Player speed" defaultValue={speed}
        disabled={!editable} min={0} step="any" onKeyDown={e => {
          if (e.key === 'Escape') e.currentTarget.value = String(speed);
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
        }}
        onBlur={e => {
          const next = e.currentTarget.valueAsNumber;
          if (playerProperties.fields.speed.codec.accepts(next)) save('speed', next);
          else e.currentTarget.value = String(speed);
        }} />×</span>
    </PlayerProperty>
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
