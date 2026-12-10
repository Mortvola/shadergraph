import React from 'react';
import type { FolderInterface, ProjectInterface, ProjectItemLike} from './Types/types';
import ProjectItem from './ProjectItem';
import { useStores } from '../State/store';
import { observer } from 'mobx-react-lite';
import styles from './Project.module.scss';
import { isTreeNode } from '../Scene/Types/Types';
import NewProjectItem from './NewProjectItem';
import Modal from 'react-bootstrap/Modal';

type PropsType = {
  project: ProjectInterface,
  folder: FolderInterface,
  onSelect: (item: ProjectItemLike) => void,
  onOpen?: (item: ProjectItemLike) => void,
  level: number,
  children?: React.ReactNode,
}

const ProjectFolder: React.FC<PropsType> = observer(({
  project,
  folder,
  onSelect,
  onOpen,
  level,
  children,
}) => {
  const store = useStores();

  React.useEffect(() => {
    if (level > 0) {
      project.getFolder(folder);
    }
  }, [project, folder, level])

  const [droppable, setDroppable] = React.useState<boolean>(false);
  const [moveError, setMoveError] = React.useState(false);
  const [prefabError, setPrefabError] = React.useState<string | null>(null);

  const handleDragOver: React.DragEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    if ((
      event.dataTransfer.types[0] === 'application/project-item'
      && store.draggingItem
      && store.draggingItem.parent
      && store.draggingItem.parent !== folder
      && !folder.isAncestor(store.draggingItem)
    )) {
      event.dataTransfer.dropEffect = 'move';
      setDroppable(true);
    } else if ((
      event.dataTransfer.types[0] === 'application/scene-item'
      && store.scene?.draggingNode
    )) {
      event.dataTransfer.dropEffect = 'copy';
      setDroppable(true);
    }
    else {
      event.dataTransfer.dropEffect = 'none';
    }
  }

  const handleDragLeave = () => {
    setDroppable(false);
  }

  const handleDrop: React.DragEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    if (droppable) {
      if (event.dataTransfer.types[0] === 'application/project-item') {
        const item = store.draggingItem;

        if (item) {
          setMoveError(false);
          folder.moveItem(item).catch(() => setMoveError(true));
        }
      }
      else if (event.dataTransfer.types[0] === 'application/scene-item') {
        const scene = store.scene;
        if (isTreeNode(scene?.draggingNode)) {
          setPrefabError(null);
          scene.createPrefab(scene.draggingNode, folder).catch((error: unknown) => {
            setPrefabError(error instanceof Error ? error.message : 'Could not create the prefab.');
          });
        }
      }

      setDroppable(false);
    }
  }

  const renderFolderItems = () => (
    folder.items.map((i) => (
      i.type === 'folder'
        ? (
            <ProjectFolder
              project={project}
              key={`children:${i.id}`}
              folder={i as FolderInterface}
              onSelect={onSelect}
              onOpen={onOpen}
              level={level + 1}
            />
        )
        : (
          <ProjectItem
            key={`${i.type}:${i.id}`}
            item={i}
            onSelect={onSelect}
            onOpen={onOpen}
            selected={i.id === project.selectedItem?.id}
            draggable
          />
        )
    ))
  )

  return (
    <div
      className={`${styles.folder} ${droppable ? styles.droppable : undefined}`}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      <Modal show={prefabError !== null} onHide={() => setPrefabError(null)} aria-label="Prefab creation error">
        <Modal.Header closeButton>
          <Modal.Title>Prefab creation error</Modal.Title>
        </Modal.Header>
        <Modal.Body>{prefabError}</Modal.Body>
      </Modal>
      {/*
          The value multiplied by level is the height of the item. This value and
          the corresponding value in css must be kept in sync
      */}
      <div className={styles.item} style={{ top: level * 21, zIndex: 100 - level }}>
        <div
          className={`${styles.collapser} ${(folder as FolderInterface).open ? styles.open : ''}`}
          onClick={() => { (folder as FolderInterface).toggleOpen()}}
        />
        <div className={styles.itemWrapper}>
          <ProjectItem
            key={`${folder.type}:${folder.id}`}
            item={folder}
            onSelect={onSelect}
            onOpen={onOpen}
            selected={folder.id === project.selectedItem?.id}
            draggable
          />
          {
            children
          }
        </div>
      </div>

      <div
        style={{ paddingLeft: 12 }}
      >
        <NewProjectItem project={project} folder={folder} />
        {moveError && <div role="alert">Could not move the project item.</div>}
        {
          folder.open
            ? renderFolderItems()
            : null
        }
      </div>
    </div>
  )
})

export default ProjectFolder;
