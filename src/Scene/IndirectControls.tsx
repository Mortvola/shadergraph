import React from 'react';
import { observer } from 'mobx-react-lite';
import type SceneIndirectRuntime from './SceneIndirectRuntime';
import type { Quality } from './IndirectStorage';
import styles from './Scene.module.scss';

export default observer(function IndirectControls({ runtime }: { runtime: SceneIndirectRuntime }) {
  const { status, blocked, error, saved } = runtime;
  const [choice, setChoice] = React.useState<Quality>();
  const busy = status === 'Clearing' || status === 'Loading';
  const baking = status === 'Baking';
  const percent = Math.floor(runtime.progress*100);
  return <details className={styles.indirect}>
    <summary>Indirect lighting · <span role="status">
      {status}{baking && ' ' + percent + '%'}{status === 'Ready' && ' · ' + runtime.quality}
    </span></summary>
    <div className={styles.probeControls}>
      <small>Mark lights and opaque meshes Static to include them. Use PBR materials to see bounced light.
        Bakes are saved in this browser.</small>
      {baking ? <>
        <progress aria-label="Baking indirect lighting" value={runtime.progress} max={1} />
        <button type="button" onClick={() => runtime.cancel()}>Cancel bake</button>
      </> : <>
        <select aria-label="Bake quality" disabled={busy} value={choice ?? runtime.quality}
          onChange={e => setChoice(e.target.value as Quality)}>
          <option>Preview</option>
          <option>Full</option>
        </select>
        <button type="button" disabled={busy || !!blocked} onClick={() => void runtime.bake(choice)}>
          {saved ? 'Rebake' : 'Bake'}
        </button>
        {(saved || error) && <button type="button" disabled={status === 'Clearing'}
          onClick={() => void runtime.clear()}>Clear bake</button>}
        {blocked && <small>{blocked}</small>}
      </>}
      {error && <small role="alert">{error}</small>}
    </div>
  </details>;
});
