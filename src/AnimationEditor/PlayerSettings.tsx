import React from 'react';
import { observer } from 'mobx-react-lite';
import type AnimationPlayer from '../Animation/AnimationPlayer';
import type Playback from '../Animation/Playback';
import type SceneNode from '../Scene/Types/SceneNode';
import { ComponentType } from '../Renderer/Types';

type Props = {
  node: SceneNode, player: AnimationPlayer, editable: boolean, playback?: Playback, clipId: number,
};

export default observer(function PlayerSettings({ node, player, editable, playback, clipId }: Props) {
  const { clips, autoplay, speed } = player.settings;
  function save(key: 'autoplay' | 'speed', value: number | string | null) {
    if (!editable || player.settings[key] === value) return;
    node.scene.setComponentProperty<number | string | null>(node, {
      componentType: ComponentType.AnimationPlayer, path: [key], grouping: 'discrete',
      field: {
        get: () => player.settings[key],
        replace: next => player.replace({ ...player.settings, [key]: next }),
      },
      defaultValue: key === 'speed' ? 1 : null,
    }, value);
  }
  const current = playback?.active ? playback.status(player) : undefined;
  const assigned = clips.some(entry => entry.clipId === clipId);
  return <>
    <label>Autoplay <select aria-label="Autoplay" value={autoplay ?? ''} disabled={!editable || !clips.length}
      onChange={e => save('autoplay', e.target.value || null)}>
      <option value="">Off</option>
      {clips.map(entry => <option key={entry.alias} value={entry.alias}>{entry.alias}</option>)}
    </select></label>
    <label>Speed <input key={speed} type="number" aria-label="Player speed" defaultValue={speed}
      disabled={!editable} min={0} step="any" onKeyDown={e => {
        if (e.key === 'Escape') e.currentTarget.value = String(speed);
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
      onBlur={e => {
        const next = e.currentTarget.valueAsNumber;
        if (Number.isFinite(next) && next > 0) save('speed', next);
        else e.currentTarget.value = String(speed);
      }} />×</label>
    {playback && !playback.solo && clips.length > 0 && <>
      <button type="button" disabled={!assigned && !current}
        onClick={() => playback.control(player, current?.playing ? 'pause' : 'play',
          current?.playing ? undefined : assigned ? clipId : current?.clipId ?? undefined)}>
        {current?.playing ? 'Pause player' : 'Play in scene'}
      </button>
      <button type="button" disabled={!current} onClick={() => playback.control(player, 'stop')}>Stop player</button>
      {current && <output>{clips.find(c => c.clipId === current.clipId)?.alias} · {current.time.toFixed(2)} s</output>}
    </>}
  </>;
});
