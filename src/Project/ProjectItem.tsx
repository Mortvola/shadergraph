import React from 'react';
import Modal from 'react-bootstrap/Modal';
import type { ProjectItemLike } from './Types/types';
import { isShaderItem, ProjectItemType } from './Types/types';
import styles from './ProjectItem.module.scss';
import { useStores } from '../State/store';
import { observer } from 'mobx-react-lite';
import ContextMenu from '../ContextMenu/ContextMenu';
import type { MenuItemLike } from '../ContextMenu/types';
import { Box, Boxes, Film, Globe } from 'lucide-react';

type PropsType = {
  item: ProjectItemLike,
  onSelect: (item: ProjectItemLike) => void,
  onOpen?: (item: ProjectItemLike) => void,
  selected: boolean,
  draggable?: boolean,
}

const ProjectItem: React.FC<PropsType> = observer(({
  item,
  onSelect,
  onOpen,
  selected,
  draggable = false,
}) => {
  const store = useStores();

  const handleClick = () => {
    onSelect(item)
  }

  const handleDoubleClick = () => {
    if (onOpen) {
      onOpen(item)
    }
  }

  const handleDragStart: React.DragEventHandler = (event) => {
    event.dataTransfer.effectAllowed = 'all';
    event.dataTransfer.clearData();
    event.dataTransfer.setData('application/project-item', item.id.toString());
    if (item.type === ProjectItemType.TreeNode && item.itemId !== null) {
      event.dataTransfer.setData('application/scene-prefab', item.itemId.toString());
    }

    store.draggingItem = item;
  }

  const handleDrag = () => {

  }

  const handleDragEnd = () => {
    store.draggingItem = null;
  }

  const [editing, setEditing] = React.useState<boolean>(false);
  const [name, setName] = React.useState<string>(item.name);
  const [savingName, setSavingName] = React.useState(false);
  const [renameError, setRenameError] = React.useState<string | null>(null);
  const renamePending = React.useRef(false);
  const rowRef = React.useRef<HTMLDivElement>(null);
  const labelRef = React.useRef<HTMLSpanElement>(null);
  const nameRef = React.useRef<HTMLInputElement>(null);

  const handleKeyDown: React.KeyboardEventHandler = async (event) => {
    if (!event.currentTarget.contains(event.target as Node)) {
      return;
    }
    event.stopPropagation();

    if (event.nativeEvent.isComposing || renamePending.current) {
      return;
    }

    if (event.key === 'Escape') {
      if (document.activeElement === nameRef.current) {
        rowRef.current?.focus({ preventScroll: true });
      }
      setEditing(false);
      return;
    }
    if (event.key !== 'Enter') {
      return;
    }

    event.preventDefault();
    if (!editing) {
      setRenameError(null);
      setName(item.name);
      setEditing(true);
      return;
    }

    renamePending.current = true;
    setSavingName(true);
    try {
      await item.changeName(name);
      if (document.activeElement === nameRef.current) {
        rowRef.current?.focus({ preventScroll: true });
      }
      setEditing(false);
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : 'Could not rename the project item.');
    } finally {
      renamePending.current = false;
      setSavingName(false);
    }
  }

  const handleBlur = () => {
    if (!renamePending.current && renameError === null) {
      setEditing(false);
    }
  }

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    setName(event.target.value)
  }

  const [showMenu, setShowMenu] = React.useState<{ x: number, y: number } | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [assetError, setAssetError] = React.useState<string | null>(null);

  const menuItems = React.useCallback((): MenuItemLike[] => {
    const items: MenuItemLike[] = [];
    if (item.parent) {
      items.push({
        name: 'Delete',
        action: () => {
          setShowMenu(null);
          item.delete().catch((error: unknown) => {
            setDeleteError(error instanceof Error ? error.message : 'Could not delete the project item.');
          });
        },
      });
    }

    if (item.type === ProjectItemType.AnimationClip) {
      items.push({
        name: 'Duplicate clip',
        action: async () => {
          const project = store.project;
          try {
            const doc = project.clips.find(item.itemId!);
            if (!doc || !item.parent) throw new Error('Could not find the animation clip.');
            const copy = await project.createAnimation(item.name + ' Copy', doc.clip, item.parent);
            await store.selectItem(copy, project);
            await store.openItem(copy, project);
          } catch (error) {
            setAssetError(error instanceof Error ? error.message : 'Could not duplicate clip.');
          }
        },
      });
    }

    if (isShaderItem(item)) {
      items.push({
        name: 'Create Material',
        action: async () => {
          const project = store.project;
          try {
            const shader = await item.getItem();
            const folder = item.parent;
            if (!shader || item.itemId === null || !folder) {
              throw new Error('Could not load the shader or find its project folder.');
            }

            const name = `${item.name} Material`;
            const material = await project.createNewItem(name, ProjectItemType.Material, folder, {
              name,
              shaderId: item.itemId,
              properties: shader.graph.properties,
            });

            if (material && store.project === project) {
              await store.selectItem(material, project);
            }
          }
          catch (error) {
            setAssetError(error instanceof Error ? error.message : 'Could not create the material.');
          }
        },
      })
    }

    return items;
  }, [item, store]);

  const handleContextMenu: React.MouseEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    if (item.parent) {
      setShowMenu({ x: event.clientX, y: event.clientY })
    }
  }

  const handleMenuClose = () => {
    setShowMenu(null);
  }

  const handleFocus: React.FocusEventHandler<HTMLInputElement> = (event) => {
    event.target.select();
  }

  const renderIcon = () => {
    switch (item.type) {
      case ProjectItemType.Environment:
        return <Globe size={14} aria-label="Environment" />;

      case ProjectItemType.AnimationClip:
        return <Film size={14} />;

      case ProjectItemType.TreeNode:
        return <Box fill="#07F" size="14" />;

      case ProjectItemType.Scene:
        return <Boxes size="14" />
    }

    return null;
  }

  return (
    <div
      ref={rowRef}
      className={`${styles.item} ${selected ? styles.selected : ''}`}
      onMouseEnter={event => {
        const label = labelRef.current;
        event.currentTarget.title = label && label.scrollWidth > label.clientWidth ? item.name : '';
      }}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      draggable={draggable}
      onDragStart={handleDragStart}
      onDrag={handleDrag}
      onDragEnd={handleDragEnd}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      onContextMenu={handleContextMenu}
    >
      {
        renderIcon()
      }
      {
        editing
          ? (
            <input
              ref={nameRef}
              type="text"
              aria-label="Project item name"
              aria-busy={savingName}
              readOnly={savingName}
              value={name}
              onBlur={handleBlur}
              onChange={handleChange}
              onDoubleClick={(event) => event.stopPropagation()}
              autoFocus
              onFocus={handleFocus}
            />
          )
          : <span ref={labelRef} className={styles.name}>{item.name}</span>
      }
      {
        showMenu
          ? <ContextMenu menuItems={menuItems} x={showMenu.x} y={showMenu.y} onClose={handleMenuClose} />
          : null
      }
      <Modal show={renameError !== null} onHide={() => setRenameError(null)} aria-label="Project rename failed">
        <Modal.Header closeButton>
          <Modal.Title>Project rename failed</Modal.Title>
        </Modal.Header>
        <Modal.Body>{renameError}</Modal.Body>
      </Modal>
      <Modal show={deleteError !== null} onHide={() => setDeleteError(null)} aria-label="Project deletion failed">
        <Modal.Header closeButton>
          <Modal.Title>Project deletion failed</Modal.Title>
        </Modal.Header>
        <Modal.Body>{deleteError}</Modal.Body>
      </Modal>
      <Modal show={assetError !== null} onHide={() => setAssetError(null)} aria-label="Asset creation failed">
        <Modal.Header closeButton>
          <Modal.Title>Asset creation failed</Modal.Title>
        </Modal.Header>
        <Modal.Body>{assetError}</Modal.Body>
      </Modal>
    </div>
  )
})

export default ProjectItem;
