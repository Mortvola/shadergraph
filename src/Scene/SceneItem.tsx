import React from 'react';
import Modal from 'react-bootstrap/Modal';
import styles from './SceneItem.module.scss';
import { observer } from 'mobx-react-lite';
import ContextMenu from '../ContextMenu/ContextMenu';
import type { MenuItemLike } from '../ContextMenu/types';
import type { SceneInterface } from './Types/Types';
import type SceneNode from './Types/SceneNode';
import { BoxIcon, ChevronRight, PlusIcon } from 'lucide-react';

type PropsType = {
  scene: SceneInterface,
  treeNode: SceneNode,
  onSelect?: (item: SceneNode) => void,
  selected: boolean,
  draggable?: boolean,
  level: number,
}

const SceneItem: React.FC<PropsType> = observer(({
  scene,
  treeNode,
  onSelect,
  selected,
  draggable = false,
  level,
}) => {
  const handleClick = () => {
    if (onSelect) {
      onSelect(treeNode)
    }
  }

  const handleDragStart: React.DragEventHandler = (event) => {
    event.dataTransfer.clearData();
    event.dataTransfer.setData('application/scene-item', treeNode.id.toString());

    scene.draggingNode = treeNode;
  }

  const handleDrag = () => {

  }

  const handleDragEnd = () => {
    scene.draggingNode = null;
  }

  const rowRef = React.useRef<HTMLDivElement>(null);
  const labelRef = React.useRef<HTMLSpanElement>(null);
  const [editing, setEditing] = React.useState<boolean>(false);
  const [name, setName] = React.useState<string>(treeNode.sceneObject.name.get() ?? 'Unknown');

  const handleKeyDown: React.KeyboardEventHandler = (event) => {
    if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) {
      return;
    }
    if (event.key === 'Enter' && !scene.sceneHistoryPending) {
      event.preventDefault();
      if (editing) {
        treeNode.changeName(name);
        rowRef.current?.focus({ preventScroll: true });
        setEditing(false);
      } else {
        setName(treeNode.sceneObject.name.get() ?? '');
        setEditing(true);
      }
    } else if (event.key === 'Escape' && editing) {
      rowRef.current?.focus({ preventScroll: true });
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
    return treeNode.canDelete ? [{
      name: treeNode.isModifierRoot ? 'Delete prefab instance' : 'Delete',
      action: () => {
        setShowMenu(null);
        treeNode.delete().catch((error: unknown) => {
          setDeleteError(error instanceof Error ? error.message : 'Could not delete the scene node.');
        });
      },
    }] : [];
  }, [treeNode]);

  const handleContextMenu: React.MouseEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    if (treeNode.canDelete) {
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
    return (
      <div>
        {
          // If the node's parent has a tree ID and the node's tree id does not match the
          // parent's then this must be an outside connection. Include a plus icon with the box icon.
          treeNode.isAddedNode && treeNode.isTopLevel
            ? <PlusIcon size="10" fill="#FFF" strokeWidth={4} />
            : null
        }
        {
          // If the node has a tree id and parent's tree id does not match the node's tree id then
          // this must be a new tree. Fill the icon with blue.
        }
        <BoxIcon fill={treeNode.isModifierRoot ? '#07F' : '#FFF'} size="14" />
      </div>
    )
  }

  const handleOpenClick = () => {
    (
      async () => {
        if (await scene.pushTree(treeNode.id, treeNode.sceneId)) {
          scene.setSelected(null)
          scene.renderScene()
        }
      }
    )()
  }

  let className = `${styles.item} ${selected ? styles.selected : ''}`;
  if (!treeNode.active) {
    className += ` ${styles.inactive}`;
  }
  if (!treeNode.isTopLevel || treeNode.isModifierRoot) {
    className = `${className} ${styles.prefab}`
  }

  return (
    <div
      className={className}
      ref={rowRef}
      onMouseEnter={event => {
        const label = labelRef.current;
        const fullName = label && label.scrollWidth > label.clientWidth ? label.textContent : '';
        const reason = treeNode.parent?.active === false ? 'Inactive because a parent is disabled' : '';
        event.currentTarget.title = [fullName, reason].filter(Boolean).join('\n');
      }}
      onClick={handleClick}
      draggable={draggable}
      onDragStart={handleDragStart}
      onDrag={handleDrag}
      onDragEnd={handleDragEnd}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      onContextMenu={handleContextMenu}
    >
      <div
        style={{
          backgroundColor: treeNode.isTopLevel && treeNode.hasOverrides ? 'blue' : undefined,
        }}
      />
      <div style={{ paddingLeft: (level - 1) * 16 }}>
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
            : <span ref={labelRef} className={styles.name}>{treeNode.sceneObject.name.get()}</span>
        }
        {
          showMenu
            ? <ContextMenu menuItems={menuItems} x={showMenu.x} y={showMenu.y} onClose={handleMenuClose} />
            : null
        }
      </div>
      {
        treeNode.isModifierRoot
          ? <ChevronRight size={16} onClick={handleOpenClick} />
          : null
      }
      <Modal show={deleteError !== null} onHide={() => setDeleteError(null)} aria-label="Scene deletion failed">
        <Modal.Header closeButton>
          <Modal.Title>Scene deletion failed</Modal.Title>
        </Modal.Header>
        <Modal.Body>{deleteError}</Modal.Body>
      </Modal>
    </div>
  )
})

export default SceneItem;
