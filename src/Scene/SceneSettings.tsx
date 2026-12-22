import React from 'react';
import Modal from 'react-bootstrap/Modal';
import { Settings } from 'lucide-react';
import { observer } from 'mobx-react-lite';
import type { SceneInterface } from './Types/Types';
import IndirectControls from './IndirectControls';
import LightingPreviewControls from './LightingPreviewControls';
import LightingPresetEditor from './LightingPresetEditor';
import styles from './Scene.module.scss';

export default observer(function SceneSettings({ scene }: { scene: SceneInterface }) {
  const [page, setPage] = React.useState<'settings' | 'presets'>();
  const close = () => setPage(undefined);
  const settings = () => setPage('settings');

  return <>
    <button type="button" aria-label="Scene Settings" title="Scene Settings" aria-haspopup="dialog" onClick={settings}>
      <Settings size={15} aria-hidden="true" />
    </button>
    {page && <Modal show onHide={close} aria-labelledby="scene-settings-title" centered scrollable>
      <Modal.Header closeButton>
        <Modal.Title id="scene-settings-title">
          {page === 'settings' ? 'Scene Settings' : 'Lighting presets'}
        </Modal.Title>
      </Modal.Header>
      {page === 'presets' ? <LightingPresetEditor scene={scene} close={close} back={settings} /> : <>
        <Modal.Body className={styles.settings}>
          <section>
            <h6>Lighting</h6>
            <LightingPreviewControls scene={scene} />
            <button type="button" onClick={() => setPage('presets')}>Lighting presets…</button>
          </section>
          {scene.indirectRuntime && <IndirectControls runtime={scene.indirectRuntime} />}
        </Modal.Body>
        <Modal.Footer><button type="button" onClick={close}>Close</button></Modal.Footer>
      </>}
    </Modal>}
  </>;
});
