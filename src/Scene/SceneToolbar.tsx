import React from 'react';
import { observer } from 'mobx-react-lite';
import { Plus, Redo2, Undo2 } from 'lucide-react';
import type { MenuItemLike } from '../ContextMenu/types';
import ContextMenu from '../ContextMenu/ContextMenu';
import styles from '../Project/Project.module.scss'
import { SceneItemType, type SceneInterface } from './Types/Types';
import { ComponentType } from '../Renderer/Types';
import CameraProps from '../Renderer/Properties/CameraProps';
import CubeProps from '../Renderer/Properties/CubeProps';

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

  const menuItems = React.useCallback((): MenuItemLike[] => ([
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
    { name: 'Create cube', action: async () => {
      const parent = scene?.selectedNode ?? scene?.root;
      if (scene && parent) {
        const cube = await scene.addChild({ type: ComponentType.Cube, props: new CubeProps() }, 'Cube', parent);
        if (cube) {
          scene.setSelected(cube);
        }
      }
    } },

    // { name: 'Create 2D game object', action: () => { store.project.addNewItem('object2D') } },
    // { name: 'Create particle system', action: () => { store.project.addNewItem('particle') } },
    // { name: 'Create folder', action: () => { store.project.createFolder() } },
  ]), [scene]);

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
      {
        showMenu
          ? <ContextMenu menuItems={menuItems} x={showMenu.x} y={showMenu.y} onClose={handleMenuClose} />
          : null
      }
    </div>
  )
});

export default SceneToolbar;
