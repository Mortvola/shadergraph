import React from 'react';
import { observer } from 'mobx-react-lite';
import SceneSettings from './SceneSettings';
import { Plus, Redo2, Undo2 } from 'lucide-react';
import type { MenuItemLike } from '../ContextMenu/types';
import ContextMenu from '../ContextMenu/ContextMenu';
import styles from '../Project/Project.module.scss'
import { SceneItemType, type SceneInterface } from './Types/Types';
import { ComponentType } from '../Renderer/Types';
import { AnimationPreviewActive } from '../AnimationEditor/AnimationDock';
import { AlignmentViewport, cameraWriteRestriction, placementName } from './CameraAuthoring';
import { CameraPoseConversion } from '../Renderer/CameraPoseConversion';
import CameraProps from '../Renderer/Properties/CameraProps';
import { meshShapeTypes } from '../Properties/Mesh';
import MeshProps from '../Renderer/Properties/MeshProps';

type PropsType = {
  scene?: SceneInterface,
}

const SceneToolbar: React.FC<PropsType> = observer(({
  scene,
}) => {
  const [showMenu, setShowMenu] = React.useState<{ x: number, y: number } | null>(null);
  const ref = React.useRef<HTMLButtonElement>(null);

  const handleAddClick = () => {
    if (!showMenu) {
      const element = ref.current;

      if (element) {
        const rect = element.getBoundingClientRect();

        setShowMenu({ x: rect.left, y: rect.bottom })
      }
    }
  }

  const handleMenuClose = () => {
    setShowMenu(null);
  }

  const viewport = React.useContext(AlignmentViewport);
  const preview = React.useContext(AnimationPreviewActive);
  const [error, setError] = React.useState<string>();
  const parent = showMenu && (scene?.selectedNode ?? scene?.root);
  const blocked = !scene || !parent || !scene.isOpenPlacement(parent) ? 'Open an editable hierarchy first.'
    : !viewport ? 'Open Scene View to create a camera.'
      : cameraWriteRestriction(viewport, preview, parent)
        ?? (!scene.supportsInitialTransform ? 'Update the server and reopen this scene to create a camera from view.'
          : undefined);

  async function createCameraFromView() {
    if (blocked || !scene || !parent || !viewport || viewport.renderer.viewMode !== 'scene'
      || (scene.selectedNode ?? scene.root) !== parent || cameraWriteRestriction(viewport, preview, parent)) return;
    setError(undefined);
    const { camera, view } = viewport.renderer;
    try {
      camera.stopMovement();
      camera.updatePose();
      const pose = new CameraPoseConversion().toLocal(camera, parent.renderNode);
      const props = new CameraProps(view.captureLens());
      const child = await scene.addChild({ type: ComponentType.Camera, props }, 'Camera', parent, pose);
      if (child && scene.isOpenPlacement(child) && (scene.selectedNode ?? scene.root) === parent) {
        scene.setSelected(child);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the camera.');
    }
  }

  const menuItems = (): MenuItemLike[] => ([
    { name: 'Create scene object', action: async () => {
      if (scene) {
        scene.addNewItem(SceneItemType.SceneObject)
      }
    } },
    { name: 'Create particle system', action: async () => {
      if (scene) {
        scene.addNewItem(SceneItemType.ParticleSystem)
      }
    } },
    { name: 'Create light', action: async () => {
      if (scene) {
        scene.addNewItem(SceneItemType.Light)
      }
    } },

    { name: 'Create camera', action: async () => {
      const parent = scene?.selectedNode ?? scene?.root;
      if (scene && parent) {
        const camera = await scene.addChild({ type: ComponentType.Camera, props: new CameraProps() }, 'Camera', parent);
        if (camera) scene.setSelected(camera);
      }
    } },
    {
      name: 'Create Camera from View', action: createCameraFromView, disabled: !!blocked,
      description: blocked ?? (parent ? 'Create a camera under ' + placementName(parent) + '.' : undefined),
    },
    ...meshShapeTypes.map(type => {
      const name = type[0].toUpperCase() + type.slice(1);
      return { name: 'Create ' + name, action: async () => {
        const parent = scene?.selectedNode ?? scene?.root;
        if (!scene || !parent) return;
        const props = new MeshProps({ geometry: { type } });
        const node = await scene.addChild({ type: ComponentType.Mesh, props }, name, parent);
        if (node) scene.setSelected(node);
      } };
    }),

    // { name: 'Create 2D game object', action: () => { store.project.addNewItem('object2D') } },
    // { name: 'Create particle system', action: () => { store.project.addNewItem('particle') } },
    // { name: 'Create folder', action: () => { store.project.createFolder() } },
  ]);

  const undoLabel = scene?.undoSceneLabel ?? 'Undo scene edit';
  const redoLabel = scene?.redoSceneLabel ?? 'Redo scene edit';

  return (
    <div className={styles.toolbar}>
      <button ref={ref} type="button" aria-label="Add scene item" title="Add scene item" onClick={handleAddClick}>
        <Plus size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={undoLabel}
        title={undoLabel}
        disabled={!scene?.canUndoScene}
        onClick={event => {
          // Some browsers leave the previous input focused when clicking a button.
          event.currentTarget.focus({ preventScroll: true });
          void scene?.stepSceneHistory('undo');
        }}
      >
        <Undo2 size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={redoLabel}
        title={redoLabel}
        disabled={!scene?.canRedoScene}
        onClick={() => void scene?.stepSceneHistory('redo')}
      >
        <Redo2 size={14} aria-hidden="true" />
      </button>
      {scene && scene.rootStack.length === 1 && <SceneSettings key={scene.id} scene={scene} />}
      {error && <small role="alert">{error}</small>}
      {
        showMenu
          ? <ContextMenu menuItems={menuItems} x={showMenu.x} y={showMenu.y} onClose={handleMenuClose} />
          : null
      }
    </div>
  )
});

export default SceneToolbar;
