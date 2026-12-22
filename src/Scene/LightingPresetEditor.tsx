import React from 'react';
import Modal from 'react-bootstrap/Modal';
import { observer } from 'mobx-react-lite';
import { descendants, referenceKey } from './SceneObjectReference';
import { applyIssues, capturePresetLight } from './PresetTargets';
import type { LightingPreset } from './LightingPresets';
import type { SceneInterface } from './Types/Types';
import styles from './Scene.module.scss';

type Mode = 'browse' | 'create' | 'update' | 'rename' | 'duplicate' | 'delete';
type Props = { scene: SceneInterface, close: () => void };

export default observer(function LightingPresetEditor({ scene, close }: Props) {
  const { lightingPresets: presets, lightingPreview: preview, root } = scene;
  const [id, select] = React.useState(preview.activeId ?? presets[0]?.id);
  const [mode, setMode] = React.useState<Mode>(presets.length ? 'browse' : 'create');
  const [name, setName] = React.useState('');
  const [error, setError] = React.useState('');
  const preset = presets.find(p => p.id === id);
  const pending = scene.sceneHistoryPending;
  const blocked = preview.blocked;
  const capturing = mode === 'create' || mode === 'update';
  const naming = mode === 'create' || mode === 'duplicate' || mode === 'rename';
  const [selection, setSelection] = React.useState(() => initialSelection());
  function initialSelection(source?: LightingPreset) {
    const selected = new Map<string, boolean>();
    if (source) {
      for (const light of source.lights) if (light.target) selected.set(referenceKey(light.target), light.enabled);
    } else if (root && scene.selectedNode) {
      const entry = descendants(root, false).find(e => e.node === scene.selectedNode && e.node.lightDrawable);
      if (entry) selected.set(referenceKey(entry.address), true);
    }
    return selected;
  }
  if (!root) return null;
  const lights = capturing ? descendants(root).filter(e => e.node.lightDrawable) : [];
  const chosen = lights.filter(e => selection.has(referenceKey(e.address)));
  const issues = mode === 'browse' && preset ? applyIssues(root, preset).issues : [];
  const trimmed = name.trim();
  const duplicate = naming && presets.some(p => (mode !== 'rename' || p !== preset)
    && p.name.normalize().toLowerCase() === trimmed.normalize().toLowerCase());
  const invalid = !!blocked || (naming && (!trimmed || duplicate)) || (capturing && !chosen.length);

  function begin(next: Mode) {
    setError('');
    setMode(next);
    setName(next === 'rename' ? preset!.name : next === 'duplicate' ? preset!.name + ' copy' : '');
    if (next === 'create' || next === 'update') setSelection(initialSelection(next === 'update' ? preset : undefined));
  }

  async function save() {
    if (invalid || mode === 'browse') return;
    try {
      let result: LightingPreset | undefined;
      if (capturing) {
        const source = mode === 'update' ? preset : undefined;
        const prior = new Map(source?.lights.map(l => [l.target && referenceKey(l.target), l.id]));
        result = {
          version: 1, id: source?.id ?? crypto.randomUUID(), name: source?.name ?? trimmed,
          lights: chosen.map(({ node, address }) => {
            const key = referenceKey(address);
            return capturePresetLight(node, address, prior.get(key) ?? crypto.randomUUID(), selection.get(key)!);
          }),
        };
      } else if (mode !== 'delete' && preset) {
        result = { ...preset, name: trimmed, id: mode === 'duplicate' ? crypto.randomUUID() : preset.id };
      }
      const next = mode === 'duplicate' || mode === 'create' ? [...presets, result!]
        : presets.flatMap(p => p !== preset ? [p] : result ? [result] : []);
      await scene.setLightingPresets(next);
      const message = scene.saveErrors.get('lighting-presets');
      if (message) return setError(message);
      select(result?.id ?? next[0]?.id);
      begin('browse');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return <Modal show onHide={close} aria-label="Lighting presets" centered scrollable>
    <Modal.Header closeButton><Modal.Title>Lighting presets</Modal.Title></Modal.Header>
    <Modal.Body className={styles.presetEditor}>
      {mode === 'browse' ? <>
        {preset && <>
          <select aria-label="Saved preset" value={preset.id} disabled={pending}
            onChange={e => { select(e.target.value); setError(''); }}>
            {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <small>{preset.lights.length} {preset.lights.length === 1 ? 'light' : 'lights'}</small>
          <div>
            <button disabled={!!blocked} onClick={() => begin('rename')}>Rename</button>
            <button disabled={!!blocked} onClick={() => begin('duplicate')}>Duplicate</button>
            <button disabled={!!blocked} onClick={() => begin('delete')}>Delete</button>
          </div>
          <button disabled={!!blocked} onClick={() => begin('update')}>Update from Scene</button>
          <small>Replace the preset with the selected lights’ authored settings.</small>
          <div>
            <button disabled={!!blocked} onClick={() => { preview.start(preset.id); close(); }}>Preview</button>
            {preview.activeId && <button onClick={() => preview.exit()}>Exit preview</button>}
            <button disabled={!!blocked || !!issues.length} onClick={async () => {
              await scene.applyLightingPreset(preset.id);
              const message = scene.saveErrors.get('apply-lighting');
              if (message) setError(message);
              else close();
            }}>Apply to Scene</button>
          </div>
          <small>Apply exits preview and writes the preset to the scene as one undoable edit.</small>
          {issues.map((issue, i) => <small role="alert" key={i}>{issue}</small>)}
        </>}
        <button disabled={!!blocked} onClick={() => begin('create')}>New preset</button>
      </> : <>
        {naming && <label>Preset name <input value={name} maxLength={128}
          onChange={e => setName(e.target.value)} /></label>}
        {duplicate && <small role="alert">That preset name is already in use.</small>}
        {mode === 'delete' && <p>Delete “{preset?.name}” and keep the current scene lights?</p>}
        {capturing && <>
          {mode === 'update' && <strong>Update “{preset?.name}”</strong>}
          <small>Choose lights to capture from the scene. Preview values are excluded.
            Uncheck Light On to turn a light off in preview only.</small>
          {!lights.length ? <p>Add a light to the scene first.</p> : <>
            <div>
              <button onClick={() => setSelection(new Map(lights.map(({ address }) =>
                [referenceKey(address), selection.get(referenceKey(address)) ?? true])))}>Select all</button>
              <button onClick={() => setSelection(new Map())}>Clear selection</button>
            </div>
            {lights.map(({ address, label }, i) => {
              const key = referenceKey(address);
              const selected = selection.has(key);
              return <div key={key}>
                <label><input type="checkbox" checked={selected} onChange={() => {
                  const next = new Map(selection);
                  if (selected) next.delete(key);
                  else next.set(key, true);
                  setSelection(next);
                }} /> {i + 1}. {label}</label>
                {selected && <label><input type="checkbox" checked={selection.get(key)}
                  onChange={e => setSelection(new Map(selection).set(key, e.target.checked))} /> Light On</label>}
              </div>;
            })}
          </>}
          {mode === 'update' && preset?.lights.some(l => !l.target) &&
            <small role="alert">Updating will drop missing entries.</small>}
        </>}
      </>}
      {blocked && <small role="status">{blocked}</small>}
      {error && <small role="alert">{error}</small>}
    </Modal.Body>
    <Modal.Footer>
      {mode === 'browse' ? <button onClick={close}>Close</button> : <>
        <button disabled={pending} onClick={() => presets.length ? begin('browse') : close()}>Cancel</button>
        <button disabled={invalid} onClick={() => void save()}>
          {mode === 'delete' ? 'Delete preset' : mode === 'update' ? 'Update preset' : 'Save preset'}
        </button>
      </>}
    </Modal.Footer>
  </Modal>;
});
