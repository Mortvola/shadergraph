import LightingPresetEditor from './LightingPresetEditor';
import React from 'react';
import { observer } from 'mobx-react-lite';
import type { SceneInterface } from './Types/Types';
import styles from './Scene.module.scss';

export default observer(function LightingPreviewControls({ scene }: { scene: SceneInterface }) {
  const [managing, manage] = React.useState(false);
  const preview = scene.lightingPreview;
  const { activeId, failure, blocked } = preview;
  return <div className={styles.indirect}>
    <div className={styles.probeControls}>
      {scene.lightingPresets.length > 0 && <>
        <label htmlFor="lighting-preview">Lighting preview</label>
        <select id="lighting-preview" value={activeId ?? ''} disabled={!!blocked}
          onChange={e => e.target.value ? preview.start(e.target.value) : preview.exit()}>
          <option value="">Off</option>
          {scene.lightingPresets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {activeId && <button type="button" onClick={() => preview.exit()}>Exit preview</button>}
        {blocked && <small>{blocked}</small>}
        {activeId && scene.indirectRuntime?.status === 'Stale' && <small role="status">Baked bounce suspended</small>}
        {activeId && scene.probeRuntime?.status === 'Stale' && <small role="status">Reflection capture is stale</small>}
        {failure && <>
          <small role="alert">Cannot preview {failure.preset.name}. Select a compatible replacement light.</small>
          {failure.issues.map(({ entry, reason }) => <React.Fragment key={entry}>
            <small>Light {failure.preset.lights.findIndex(l => l.id === entry) + 1} · {reason}</small>
            <button type="button" disabled={!!blocked || !preview.replacement(entry)}
              onClick={() => void preview.repair(entry)}>Use selected light</button>
            <button type="button" disabled={!!blocked} onClick={() => void preview.repair(entry, true)}>
              {failure.preset.lights.length === 1 ? 'Remove preset' : 'Remove entry'}
            </button>
          </React.Fragment>)}
          <button type="button" onClick={() => preview.exit()}>Dismiss</button>
        </>}
      </>}
      <button type="button" onClick={() => manage(true)}>Lighting presets…</button>
      {managing && <LightingPresetEditor scene={scene} close={() => manage(false)} />}
    </div>
  </div>;
});
