import React from 'react';
import { observer } from 'mobx-react-lite';
import type SceneProbeRuntime from './SceneProbeRuntime';
import styles from './Scene.module.scss';

export default observer(function ProbeControls({ runtime }: { runtime: SceneProbeRuntime }) {
  const { node, status, blocked, error } = runtime;
  const capturing = status === 'Capturing';
  return <div className={styles.probeControls} aria-label="Reflection probe">
    <span role="status">{node ? status : 'Disabled'}</span>
    {capturing
      ? <button type="button" onClick={() => runtime.cancel()}>Cancel capture</button>
      : <button type="button" disabled={!!blocked} onClick={() => void runtime.refresh()}>
        {error ? 'Retry capture' : 'Refresh'}
      </button>}
    {capturing && <progress aria-label="Capturing reflections" />}
    {error && <small role="alert">{error}</small>}
    {blocked && !capturing && <small>{blocked}</small>}
  </div>;
});
