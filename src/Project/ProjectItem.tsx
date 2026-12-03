import React from 'react';
import Modal from 'react-bootstrap/Modal';
import type { FolderInterface, ProjectItemLike } from './Types/types';
import { isShaderItem, ProjectItemType } from './Types/types';
import styles from './ProjectItem.module.scss';
import { useStores } from '../State/store';
import { observer } from 'mobx-react-lite';
import ContextMenu from '../ContextMenu/ContextMenu';
import type { MenuItemLike } from '../ContextMenu/types';
import Http from '../Http/src';
import type { MaterialItemInterface } from '../State/types';
import { runInAction } from 'mobx';
import ProjectItemObject from '../Project/Types/ProjectItem';
import type { ProjectItemRecord } from '../State/ProjectItemRecord';
import { Box, Boxes } from 'lucide-react';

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

  const handleKeyDown: React.KeyboardEventHandler = (event) => {
    event.stopPropagation();

    if (event.code === 'Enter') {
      setEditing((prev) => {
        if (prev) {
          item.changeName(name)
        }

        return !prev
      });
    }
    else if (event.code === 'Escape') {
      setEditing(false);
    }
  }

  const handleBlur = () => {
    setEditing(false);
  }

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    setName(event.target.value)
  }

  const [showMenu, setShowMenu] = React.useState<{ x: number, y: number } | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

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

    if (isShaderItem(item)) {
      items.push({
        name: 'Create Material',
        action: async () => {
          const project = store.project;
          const shader = await item.getItem();

          if (shader) {
            const response = await Http.post<unknown, ProjectItemRecord>('/api/materials', {
              name: `${item.name} Material`,
              shaderId: item.itemId,
              properties: shader.graph.properties,
            })

            if (response) {
              const rec = await response.body()

              const newItem = new ProjectItemObject<MaterialItemInterface>(
                rec.id, rec.name, rec.type, item.parent, rec.itemId,
              );

              (item.parent as FolderInterface).addItem(newItem)

              runInAction(() => {
                store.selectItem(newItem, project);
              })
            }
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
      case ProjectItemType.TreeNode:
        return <Box fill="#07F" size="14" />;

      case ProjectItemType.Scene:
        return <Boxes size="14" />
    }

    return null;
  }

  return (
    <div
      className={`${styles.item} ${selected ? styles.selected : ''}`}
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
              type="text"
              value={name}
              onBlur={handleBlur}
              onChange={handleChange}
              autoFocus
              onFocus={handleFocus}
            />
          )
          : `${item.name}`
      }
      {
        showMenu
          ? <ContextMenu menuItems={menuItems} x={showMenu.x} y={showMenu.y} onClose={handleMenuClose} />
          : null
      }
      <Modal show={deleteError !== null} onHide={() => setDeleteError(null)} aria-label="Project deletion failed">
        <Modal.Header closeButton>
          <Modal.Title>Project deletion failed</Modal.Title>
        </Modal.Header>
        <Modal.Body>{deleteError}</Modal.Body>
      </Modal>
    </div>
  )
})

export default ProjectItem;
