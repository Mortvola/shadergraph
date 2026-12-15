import React from 'react';
import { observer } from 'mobx-react-lite';
import type { Clip, Cue } from '../Animation/Clip';
import { compileSequence } from '../Animation/Sequence';
import type ClipLibrary from './ClipLibrary';
import type ClipDocument from './ClipDocument';
import s from './AnimationDock.module.scss';

export function label(cue: Cue, library: ClipLibrary) {
  return cue.kind === 'clip' ? library.find(cue.clipId)?.name ?? 'Missing clip' : cue.name;
}

export function replaceCue(clip: Clip, cue: Cue): Clip {
  return { ...clip, sequence: clip.sequence?.map(item => item.id === cue.id ? cue : item) };
}

export const SequenceTools = observer(function SequenceTools({ doc, library, at, selected, choose, commit, error }: {
  doc: ClipDocument, library: ClipLibrary, at: number, selected?: Cue,
  choose: (cue: Cue) => void, commit: (clip: Clip) => void, error: (message: string) => void,
}) {
  const { clip } = doc;
  function add(cue: Cue) {
    const next = { ...clip, sequence: [...clip.sequence ?? [], cue] };
    if (cue.kind === 'clip' && compileSequence(doc.id, next, id => library.find(id)?.clip).missing) {
      return error('Cannot nest this clip. Check for circular or missing clip references.');
    }
    commit(next);
    choose(cue);
  }
  function named(kind: 'event' | 'marker', current?: Cue) {
    const name = window.prompt(kind === 'event' ? 'Event name' : 'Marker name',
      current && current.kind !== 'clip' ? current.name : '')?.trim();
    if (!name) return;
    if (name.length > 128) return error('Use a name of up to 128 characters.');
    if (current) commit(replaceCue(clip, { ...current, kind, name }));
    else add({ id: crypto.randomUUID(), time: at, kind, name });
  }
  return <>
    <button onClick={() => named('marker')}>+ Marker</button>
    <button onClick={() => named('event')}>+ Event</button>
    <select aria-label="Nest clip at playhead" value="" onChange={e =>
      add({ id: crypto.randomUUID(), time: at, kind: 'clip', clipId: Number(e.target.value) })}>
      <option value="" disabled>+ Nest clip</option>
      {library.documents.filter(item => !item.temporary && item.id !== doc.id).map(item =>
        <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {selected && <>
      <button onClick={() => choose(selected)}>Go to frame {+(selected.time * clip.frameRate).toFixed(3)}</button>
      <button disabled={at === selected.time} onClick={() => commit(replaceCue(clip, { ...selected, time: at }))}>
        Move to playhead
      </button>
      {selected.kind !== 'clip' && <button onClick={() => named(selected.kind, selected)}>Rename</button>}
      <button onClick={() => commit({ ...clip, sequence: clip.sequence?.filter(c => c !== selected) })}>Remove</button>
    </>}
  </>;
});

export function cueStyle(cue: Cue, library: ClipLibrary, duration: number, x: (time: number) => number, row: number) {
  const child = cue.kind === 'clip' && library.find(cue.clipId)?.clip;
  const end = child && !child.loop ? Math.min(duration, cue.time + child.duration) : duration;
  return {
    className: s.cue,
    'data-cue': cue.id,
    'data-kind': cue.kind,
    style: { top: 31 + row * 28, left: x(cue.time), width: child ? Math.max(6, x(end) - x(cue.time)) : 12 },
    title: label(cue, library) + ' · ' + cue.time + ' s',
  };
}
