import LightingPreviewControls from './LightingPreviewControls';
import React from 'react';
import IndirectControls from './IndirectControls';
import ProbeControls from './ProbeControls';
import SceneToolbar from './SceneToolbar';
import { observer } from 'mobx-react-lite';
import type { SceneInterface } from './Types/Types';
import SceneFolder from './SceneFolder';
import styles from './Scene.module.scss'
import type SceneNode from './Types/SceneNode';
import { PanelHeader } from '../Widgets/PanelTitle';
import { Boxes, ChevronLeft } from 'lucide-react';
import { referenceLabels } from './SceneObjectReference';

type PropsType = {
  scene?: SceneInterface,
  className?: string,
}

const Scene: React.FC<PropsType> = observer(({
  scene,
  className,
}) => {
  const handleObjectClick = (node: SceneNode) => {
    scene?.setSelected(node)
  }

  const handleBackClick = () => {
    if (scene) {
      (
        async () => {
          if (await scene.popTree()) {
            scene.setSelected(null)
            scene.renderScene()
          }
        }
      )()
    }
  }

  const header = (
    <PanelHeader icon={Boxes} name="Scene" itemName={scene?.name}>
      {scene && <SceneToolbar scene={scene} />}
    </PanelHeader>
  );

  if (scene === undefined) {
    return (
      <div className={`${styles.noScene} ${className ?? ''}`}>
        {header}
        <div className={styles.sceneName}>Select a scene to edit.</div>
      </div>
    )
  }

  return (
    <div className={`${styles.scene} ${className ?? ''}`}>
      <div>
        {header}
        {scene.environmentRuntime?.notice && <div role="status">{scene.environmentRuntime.notice}</div>}
        {scene.environmentRuntime?.error && <div role="alert">
          {scene.environmentRuntime.error}
          {scene.environmentRuntime.canRetry &&
            <button type="button" onClick={() => scene.environmentRuntime?.retry()}>Retry environment</button>}
        </div>}
        {Array.from(scene.saveErrors, ([key, message]) => <div key={key} role="alert">{message}</div>)}
        {scene.rootStack.length === 1 && scene.lightingPresets.length > 0 && <LightingPreviewControls scene={scene} />}
        {scene.indirectRuntime && <IndirectControls key={scene.id} runtime={scene.indirectRuntime} />}
        {scene.probeRuntime && scene.activeProbeStatus === 'resolved' && <div className={styles.sceneName}>
          Reflection probe · {scene.activeProbeNode?.sceneObject.name.get()}
          <ProbeControls runtime={scene.probeRuntime} />
        </div>}
        {scene.rootStack.length === 1 && scene.activeProbeStatus !== 'unassigned'
          && scene.activeProbeStatus !== 'resolved' && <div role="status">
            Active reflection probe · {referenceLabels[scene.activeProbeStatus]}
            <button type="button" disabled={scene.sceneHistoryPending}
              onClick={() => void scene.setActiveProbe(null)}>Clear Active Probe</button>
          </div>}
        {scene.rootStack.length === 1 && scene.defaultCameraStatus !== 'unassigned'
          && scene.defaultCameraStatus !== 'resolved' && <div role="status">
            Default camera · {referenceLabels[scene.defaultCameraStatus]}
            <button type="button" disabled={scene.sceneHistoryPending}
              onClick={() => void scene.setDefaultCamera(null)}>Clear Default Camera</button>
          </div>}
        {
          // Display the "back" indicator if we are not at the top
          // of the root stack
          scene.rootStack.length > 1
            ? <ChevronLeft size={16} onClick={handleBackClick} />
            : null
        }
      </div>
      <div className={styles.tree}>
        {scene.treeError && <div role="alert">{scene.treeError}</div>}
        {
          scene.root
            ? (
              <SceneFolder
                key={`${scene.rootStack.length}:${scene.root.sceneId}:${scene.root.id}`}
                scene={scene}
                folder={scene.root}
                onSelect={handleObjectClick}
                level={1}
              />
            )
            : null
        }
      </div>
    </div>
  )
})

export default Scene;
