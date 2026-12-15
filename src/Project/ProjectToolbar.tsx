import { Plus } from 'lucide-react';
import React from 'react';
import Modal from 'react-bootstrap/Modal';
import type { MenuItemLike } from '../ContextMenu/types';
import { useStores } from '../State/store';
import ContextMenu from '../ContextMenu/ContextMenu';
import styles from './Project.module.scss'
import { ProjectItemType } from './Types/types';

const ProjectToolbar: React.FC = () => {
  const store = useStores();

  const [showMenu, setShowMenu] = React.useState<{ x: number, y: number } | null>(null);
  const [importError, setImportError] = React.useState<string | null>(null);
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

  const textureInputRef = React.useRef<HTMLInputElement>(null);
  const modelInputRef = React.useRef<HTMLInputElement>(null);

  const menuItems = React.useCallback((): MenuItemLike[] => ([
    { name: 'Import texture...', action: () => {
      const inputElement = textureInputRef.current;

      if (inputElement) {
        inputElement.value = '';
        inputElement.click();
      }
    } },
    { name: 'Import model...', action: () => {
      const inputElement = modelInputRef.current;

      if (inputElement) {
        inputElement.value = '';
        inputElement.click();
      }
    } },
    { name: 'Create animation clip', action: () => { store.project.addNewItem(ProjectItemType.AnimationClip) } },
    { name: 'Create material', action: () => { store.project.addNewItem(ProjectItemType.Material) } },
    { name: 'Create shader', action: () => { store.project.addNewItem(ProjectItemType.Shader) } },
    { name: 'Create scene', action: () => { store.project.addNewItem(ProjectItemType.Scene) } },
    { name: 'Create folder', action: () => { store.project.addNewItem(ProjectItemType.Folder) } },
  ]), [store.project]);

  const handleFileSelection = (type: 'texture' | 'model'): React.ChangeEventHandler<HTMLInputElement> => {
    return async (event) => {
      const file = event.currentTarget.files?.[0];
      if (!file) {
        return;
      }

      try {
        if (type === 'texture') {
          await store.project.importTexture(file);
        }
        else {
          await store.project.importModel(file);
        }
      }
      catch (error) {
        const detail = error instanceof Error ? error.message : 'Unknown error.';
        setImportError(`Could not import "${file.name}". ${detail}`);
      }
    }
  }

  return (
    <div className={styles.toolbar}>
      <button ref={ref} type="button" aria-label="Add project item" title="Add project item" onClick={handleAddClick}>
        <Plus size={15} aria-hidden="true" />
      </button>
      <input
        ref={textureInputRef}
        type="file"
        style={{ display: 'none' }}
        accept=".png"
        // multiple={multiple}
        onChange={handleFileSelection('texture')}
      />
      <input
        ref={modelInputRef}
        type="file"
        style={{ display: 'none' }}
        accept=".fbx"
        // multiple={multiple}
        onChange={handleFileSelection('model')}
      />
      {
        showMenu
          ? <ContextMenu menuItems={menuItems} x={showMenu.x} y={showMenu.y} onClose={handleMenuClose} />
          : null
      }
      <Modal show={importError !== null} onHide={() => setImportError(null)} aria-label="Import failed">
        <Modal.Header closeButton>
          <Modal.Title>Import failed</Modal.Title>
        </Modal.Header>
        <Modal.Body>{importError}</Modal.Body>
      </Modal>
    </div>
  )
}

export default ProjectToolbar;
