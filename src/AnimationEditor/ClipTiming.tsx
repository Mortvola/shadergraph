import React from 'react';
import { setClipTiming, type Clip } from '../Animation/Clip';

type Props = { clip: Clip, commit: (clip: Clip) => void, error: (message: string) => void };

export default function ClipTiming({ clip, commit, error }: Props) {
  function field(name: string, property: 'duration' | 'frameRate') {
    const value = clip[property];
    return <input aria-label={name} title={name} key={value} type="number" defaultValue={value}
      step={property === 'duration' ? 'any' : 1}
      onKeyDown={e => {
        if (e.key === 'Escape') e.currentTarget.value = String(value);
        if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
      }}
      onBlur={e => {
        const next = e.currentTarget.valueAsNumber;
        if (next === value) return;
        try {
          commit(setClipTiming(clip, property === 'duration' ? next : clip.duration,
            property === 'frameRate' ? next : clip.frameRate));
        } catch (cause) {
          e.currentTarget.value = String(value);
          error((cause as Error).message);
        }
      }} />;
  }
  return <>
    <label>{field('Clip duration in seconds', 'duration')} s</label>
    <label>{field('Frame rate', 'frameRate')} fps</label>
  </>;
}
