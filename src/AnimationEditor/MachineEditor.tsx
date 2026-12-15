import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import type { Machine, State, Transition, Operator } from '../Animation/Machine';
import s from './MachineEditor.module.scss';

type Asset = { id: number, name: string };
type Props = {
  clips: Asset[], initial?: Machine, selected: number, active?: string,
  close: () => void, save: (machine?: Machine) => void,
};

function unique(name: string, items: { name: string }[]) {
  let result = name;
  for (let i = 2; items.some(item => item.name === result); i++) result = name + ' ' + i;
  return result;
}

function createState(asset: Asset, states: State[]) {
  let x = 36, y = 52;
  while (states.some(state => Math.abs(state.x - x) < 160 && Math.abs(state.y - y) < 84)) {
    if (x < 280) x += 246;
    else { x = 36; y += 156; }
  }
  return { id: crypto.randomUUID(), name: unique(asset.name, states), clipId: asset.id, x, y };
}

function line(a: State, b: State) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const scale = Math.min(0.45, 82 / Math.abs(dx), 38 / Math.abs(dy));
  const x = a.x + 76, y = a.y + 32;
  const ox = Math.abs(dx) > Math.abs(dy) ? 0 : Math.sign(dy) * 12;
  const oy = Math.abs(dx) > Math.abs(dy) ? -Math.sign(dx) * 12 : 0;
  return `M${x + dx * scale + ox} ${y + dy * scale + oy} L${x + dx * (1 - scale) + ox} ${y + dy * (1 - scale) + oy}`;
}

function Numeric({ value, change, label, min, max }: {
  value: number, change: (n: number) => void, label: string, min?: number, max?: number,
}) {
  return <input key={value} type="number" aria-label={label} min={min} max={max} step="any" defaultValue={value}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onBlur={e => {
      const input = e.currentTarget;
      if (input.validity.valid && Number.isFinite(input.valueAsNumber)) change(input.valueAsNumber);
      else input.value = String(value);
    }} />;
}

export default function MachineEditor({ clips, initial, selected, active, close, save }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ x: number, y: number }>();
  const asset = clips.find(clip => clip.id === selected) ?? clips[0];
  const [graph, set] = useState<Machine>(() => {
    if (initial) return initial;
    const state = createState(asset, []);
    return { enabled: true, entry: state.id, states: [state], transitions: [], parameters: [], layers: [] };
  });
  const { states, transitions, parameters, layers } = graph;
  const [id, select] = useState(graph.entry);
  const [connecting, connect] = useState(false);
  const state = states.find(item => item.id === id)!;
  const [tab, show] = useState<'State' | 'Parameters' | 'Layers'>('State');
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function update(patch: Partial<Machine>) {
    set(previous => ({ ...previous, ...patch }));
  }
  function edit(item: State, patch: Partial<State>) {
    set(previous => ({ ...previous, states: previous.states.map(a => a.id === item.id ? { ...a, ...patch } : a) }));
  }
  function removeState() {
    const remaining = states.filter(item => item !== state);
    const entry = graph.entry === id ? remaining[0].id : graph.entry;
    update({ entry, states: remaining, transitions: transitions.filter(t => t.from !== id && t.to !== id) });
    select(entry);
    connect(false);
  }
  function choose(target: State) {
    show('State');
    if (connecting && target.id !== id) {
      const automatic = transitions.some(edge => edge.from === id && !edge.condition);
      const condition = automatic && parameters.length
        ? { parameter: parameters[0].id, op: '>' as const, value: 0 } : undefined;
      update({ transitions: [...transitions, { from: id, to: target.id, fade: 0.25, condition }] });
    } else select(target.id);
    connect(false);
  }
  function transition(edge: Transition, patch: Partial<Transition>) {
    update({ transitions: transitions.map(t => t === edge ? { ...edge, ...patch } : t) });
  }
  function clipSelect(value: number, change: (clip: number) => void) {
    return <select aria-label="Animation asset" value={value} onChange={e => change(Number(e.target.value))}>
      {!clips.some(clip => clip.id === value) && <option value={value}>Missing clip</option>}
      {clips.map(clip => <option key={clip.id} value={clip.id}>{clip.name}</option>)}
    </select>;
  }
  const outgoing = transitions.filter(edge => edge.from === id);
  const duplicate = [states, parameters].some(items =>
    items.some(item => !item.name.trim()) || new Set(items.map(item => item.name.trim())).size !== items.length);
  const missing = [...states, ...layers].some(item => !clips.some(clip => clip.id === item.clipId));
  const error = duplicate ? 'Use unique, nonempty state and parameter names.'
    : missing ? 'Replace missing clips before saving.' : '';
  const width = Math.max(580, ...states.map(item => item.x + 216));
  const height = Math.max(440, ...states.map(item => item.y + 128));
  return createPortal(<dialog ref={dialog} className={s.dialog} aria-label="State machine"
    onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <header><strong>State machine</strong>
      <label><input type="checkbox" checked={graph.enabled}
        onChange={e => update({ enabled: e.target.checked })} /> Run on scene play</label>
      <button aria-label="Close" onClick={close}><X /></button>
    </header>
    <div className={s.body}>
      <div className={s.left}>
        <div className={s.tools}>
          <button disabled={!asset} aria-label="Add state" onClick={() => {
            const next = clips.find(clip => !states.some(state => state.clipId === clip.id)) ?? asset;
            const item = createState(next, states);
            update({ states: [...states, item] });
            select(item.id);
            connect(false);
            show('State');
          }}><Plus /> State</button>
          <button disabled={states.length < 2 || (!parameters.length && outgoing.some(t => !t.condition))}
            aria-pressed={connecting} onClick={() => { connect(!connecting); show('State'); }}>
            {connecting ? 'Cancel link' : 'Connect'}
          </button>
          <span>{connecting ? 'Click the destination state' : 'Drag states to arrange'}</span>
        </div>
        <div className={s.canvas}><div style={{ width, height }}>
          <svg width={width} height={height}>
            <defs><marker id="transitionArrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
              <path d="M0 0 L6 3 L0 6Z" fill="context-stroke" />
            </marker></defs>
            {transitions.map((edge, i) => <path key={i}
              d={line(states.find(a => a.id === edge.from)!, states.find(b => b.id === edge.to)!)}
              stroke={edge.from === id ? '#206bc1' : '#72859a'} strokeWidth="2"
              strokeDasharray={edge.condition ? '5 3' : undefined} markerEnd="url(#transitionArrow)" />)}
          </svg>
          {states.map(item => <button className={s.node} key={item.id} aria-pressed={item === state}
            style={{ left: item.x, top: item.y }} onClick={() => choose(item)}
            onPointerDown={e => {
              if (connecting || e.button !== 0) return;
              drag.current = { x: e.clientX - item.x, y: e.clientY - item.y };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
              if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              edit(item, { x: Math.max(12, e.clientX - drag.current.x), y: Math.max(22, e.clientY - drag.current.y) });
            }} onLostPointerCapture={() => { drag.current = undefined; }}>
            <small>{graph.entry === item.id && 'ENTRY '}{active === item.id && '● LIVE'}</small>
            <strong>{item.name}</strong><span>{clips.find(c => c.id === item.clipId)?.name ?? 'Missing clip'}</span>
          </button>)}
        </div></div>
      </div>
      <aside>
        <nav>{(['State', 'Parameters', 'Layers'] as const).map(name =>
          <button key={name} aria-pressed={tab === name} onClick={() => { show(name); connect(false); }}>
            {name}
          </button>)}</nav>
        {tab === 'State' && <>
          <label>Name <input value={state.name} onChange={e => edit(state, { name: e.target.value })} /></label>
          <label>Clip {clipSelect(state.clipId, clipId => edit(state, { clipId }))}</label>
          <div className={s.row}>
            <button disabled={graph.entry === id} onClick={() => update({ entry: id })}>
              {graph.entry === id ? 'Entry state' : 'Set as entry'}
            </button>
            <button disabled={states.length < 2} onClick={removeState}>Remove state</button>
          </div>
          <h4>Outgoing transitions</h4>
          {!outgoing.length && <p>Add a second state, select the source, then click Connect and the destination.</p>}
          {outgoing.map((edge, i) => {
            const c = edge.condition;
            return <section key={i}>
              <div className={s.row}><strong>→ {states.find(a => a.id === edge.to)?.name}</strong>
                <button aria-label="Remove transition" onClick={() =>
                  update({ transitions: transitions.filter(t => t !== edge) })}><Trash2 /></button>
              </div>
              <label>When <select value={c?.parameter ?? ''} onChange={e => transition(edge, {
                condition: e.target.value ? { parameter: e.target.value, op: c?.op ?? '>', value: c?.value ?? 0 }
                  : undefined,
              })}>
                <option value="" disabled={outgoing.some(t => t !== edge && !t.condition)}>Clip ends</option>
                {parameters.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
              {c && <div className={s.row}>
                <select aria-label="Comparison" value={c.op} onChange={e =>
                  transition(edge, { condition: { ...c, op: e.target.value as Operator } })}>
                  {['>', '>=', '<', '<=', '==', '!='].map(op => <option key={op}>{op}</option>)}
                </select>
                <Numeric label="Threshold" value={c.value}
                  change={value => transition(edge, { condition: { ...c, value } })} />
              </div>}
              <label>Fade (s) <Numeric min={0} label="Fade seconds" value={edge.fade}
                change={fade => transition(edge, { fade })} /></label>
            </section>;
          })}
          <p>Add parameters for conditional links. The first matching condition wins.</p>
        </>}
        {tab === 'Parameters' && <>
          <p>Set defaults here. Change live values in the Inspector during scene playback.</p>
          {parameters.map(p => <section key={p.id}>
            <label>Name <input value={p.name} onChange={e => update({ parameters: parameters.map(item =>
              item === p ? { ...p, name: e.target.value } : item) })} /></label>
            <label>Default <Numeric label="Default value" value={p.value} change={value =>
              update({ parameters: parameters.map(item => item === p ? { ...p, value } : item) })} /></label>
            <button onClick={() => {
              if (transitions.some(t => t.condition?.parameter === p.id)
                && !window.confirm('Remove this parameter and its transitions?')) return;
              update({ parameters: parameters.filter(item => item !== p),
                transitions: transitions.filter(t => t.condition?.parameter !== p.id) });
            }}>Remove</button>
          </section>)}
          <button onClick={() => update({ parameters: [...parameters,
            { id: crypto.randomUUID(), name: unique('Parameter', parameters), value: 0 }] })}>+ Parameter</button>
        </>}
        {tab === 'Layers' && <>
          <p>Layers override keyed channels in order, starting with the state pose. Weight 0 mutes a layer.</p>
          {layers.map((layer, i) => {
            function move(offset: number) {
              const next = [...layers];
              next.splice(i, 1);
              next.splice(i + offset, 0, layer);
              update({ layers: next });
            }
            return <section key={i}>
              {clipSelect(layer.clipId, clipId =>
                update({ layers: layers.map(l => l === layer ? { ...l, clipId } : l) }))}
              <label>Weight <Numeric min={0} max={1} label="Layer weight" value={layer.weight}
                change={weight => update({ layers: layers.map(l => l === layer ? { ...l, weight } : l) })} /></label>
              <div className={s.row}>
                <button aria-label="Move up" disabled={!i} onClick={() => move(-1)}><ArrowUp /></button>
                <button aria-label="Move down" disabled={i === layers.length - 1}
                  onClick={() => move(1)}><ArrowDown /></button>
                <button onClick={() => update({ layers: layers.filter(l => l !== layer) })}>Remove</button>
              </div>
            </section>;
          })}
          <button disabled={!asset} onClick={() =>
            update({ layers: [...layers, { clipId: asset.id, weight: 0.5 }] })}>+ Layer</button>
        </>}
      </aside>
    </div>
    <footer>
      {initial && <button onClick={() => { if (window.confirm('Remove the state machine?')) save(); }}>
        Remove machine
      </button>}
      <span role="status">
        {error || (graph.enabled ? 'Entry state takes precedence over Autoplay.' : 'Using Autoplay.')}
      </span>
      <button onClick={close}>Cancel</button>
      <button disabled={!!error} className={s.primary} onClick={() => save(graph)}>Save graph</button>
    </footer>
  </dialog>, document.body);
}
