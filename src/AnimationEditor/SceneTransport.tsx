import React from 'react';
import { observer } from 'mobx-react-lite';
import { Pause, Play, SkipBack, Square, StepBack, StepForward } from 'lucide-react';
import type Playback from '../Animation/Playback';
import { stepFrame } from '../Animation/Transport';
import s from './AnimationDock.module.scss';

export default observer(function SceneTransport({ playback, onScenePlay }: {
  playback: Playback; onScenePlay: () => void;
}) {
  const solo = playback.solo;
  const time = solo?.time ?? playback.time;
  const playing = solo?.playing ?? playback.playing;
  const seek = (seconds: number) => solo ? solo.seek(seconds) : playback.seek(seconds);
  const step = (direction: 1 | -1) => seek(solo
    ? stepFrame(solo.clip, time, direction).time : Math.max(0, time + direction / 60));
  const button = (name: string, icon: React.ReactNode, click: () => void) => {
    const label = name + (solo ? ' clip' : ' scene');
    return <button type="button" aria-label={label} title={label} onClick={click}>{icon}</button>;
  };
  return <div className={s.transport}>
    <strong>{solo ? 'Clip' : 'Scene'}</strong>
    {button('Restart', <SkipBack />, () => {
      seek(0);
      if (!solo && playing) playback.play();
    })}
    {button('Step back', <StepBack />, () => step(-1))}
    {button(playing ? 'Pause' : 'Play', playing ? <Pause /> : <Play />,
      () => {
        if (solo) solo.toggle();
        else if (playing) playback.pause();
        else {
          playback.play();
          onScenePlay();
        }
      })}
    {button('Step forward', <StepForward />, () => step(1))}
    {button('Stop', <Square />, () => solo ? solo.stop() : playback.stop())}
    <input aria-label="Playback time" type="range" min={0} step="any"
      max={solo?.clip.duration ?? Math.max(playback.span || 2, Math.ceil(time))}
      value={time} onChange={e => seek(e.currentTarget.valueAsNumber)} />
    <output>{time.toFixed(2)} s</output>
    {!solo && <select aria-label="Scene playback rate" value={playback.rate}
      onChange={e => playback.setRate(Number(e.target.value))}>
      {[0.125, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map(rate =>
        <option value={rate} key={rate}>{rate}×</option>)}
    </select>}
    {!solo && playback.lastEvent && <span role="status">Event · {playback.lastEvent}</span>}
    {playback.catchingUp && <span role="status">Simulating…</span>}
    {playback.warning && <span role="status">{playback.warning}</span>}
  </div>;
});
