import React from 'react';
import { observer } from 'mobx-react-lite';
import { Redo2, Undo2 } from 'lucide-react';
import type { MenuItemLike } from '../ContextMenu/types';
import ContextMenu from '../ContextMenu/ContextMenu';
import styles from '../Project/Project.module.scss'
import { SceneItemType, type SceneInterface } from './Types/Types';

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

    // { name: 'Create 2D game object', action: () => { store.project.addNewItem('object2D') } },
    // { name: 'Create particle system', action: () => { store.project.addNewItem('particle') } },
    // { name: 'Create folder', action: () => { store.project.createFolder() } },
  ]), [scene]);

  return (
    <div className={styles.toolbar}>
      <button ref={ref} type="button" onClick={handleAddClick}>+</button>
      <button
        type="button"
        aria-label="Undo transform edit"
        title="Undo transform edit"
        disabled={!scene?.canUndoTransform}
        onClick={() => void scene?.stepTransformHistory('undo')}
      >
        <Undo2 size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Redo transform edit"
        title="Redo transform edit"
        disabled={!scene?.canRedoTransform}
        onClick={() => void scene?.stepTransformHistory('redo')}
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
