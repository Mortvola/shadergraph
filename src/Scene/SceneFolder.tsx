import React from 'react';
import Modal from 'react-bootstrap/Modal';
import SceneItem from './SceneItem';
import { useStores } from '../State/store';
import { observer } from 'mobx-react-lite';
import styles from './Project.module.scss';
import { SceneItemType, type SceneInterface } from './Types/Types';
import type SceneNode from './Types/SceneNode';
import { ComponentType } from '../Renderer/Types';
import ParticleSystemProps from '../Renderer/ParticleSystem/ParticleSystemProps';
import LightProps from '../Renderer/Properties/LightProps';
import { ProjectItemType } from '../Project/Types/types';

type PropsType = {
  scene: SceneInterface,
  folder: SceneNode,
  onSelect?: (item: SceneNode) => void,
  level: number,
}

const SceneFolder: React.FC<PropsType> = observer(({
  scene,
  folder,
  onSelect,
  level,
}) => {
  const store = useStores();

  // React.useEffect(() => {
  //   project.getFolder(folder);
  // }, [folder, store])

  const [droppable, setDroppable] = React.useState<boolean>(false);
  const [dropError, setDropError] = React.useState<string | null>(null);

  const getDropEffect = (transfer: DataTransfer): DataTransfer['dropEffect'] => {
    const node = scene.draggingNode;
    if (
      transfer.types.includes('application/scene-item')
      && node?.isTopLevel
      && node.parent
      && node.parent !== folder
      && node !== folder
      && !folder.isAncestor(node)
    ) {
      return 'move';
    }

    if (
      transfer.types.includes('application/scene-prefab')
      || (transfer.types.includes('application/project-item') && store.draggingItem?.type === ProjectItemType.TreeNode)
    ) {
      return 'copy';
    }

    return 'none';
  }

  const handleDragOver: React.DragEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    const effect = getDropEffect(event.dataTransfer);
    event.dataTransfer.dropEffect = effect;
    setDroppable(effect !== 'none');
  }

  const handleDragLeave: React.DragEventHandler = (event) => {
    event.stopPropagation();
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
      setDroppable(false);
    }
  }

  const handleDrop: React.DragEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();
    setDroppable(false);

    const effect = getDropEffect(event.dataTransfer);
    if (effect === 'move' && scene.draggingNode) {
      setDropError(null);
      scene.moveNode(scene.draggingNode, folder).catch((error: unknown) => {
        setDropError(error instanceof Error ? error.message : 'Could not move the scene node.');
      });
    } else if (effect === 'copy') {
      const payload = event.dataTransfer.getData('application/scene-prefab');
      const prefabId = payload ? Number(payload) : store.draggingItem?.itemId;
      if (typeof prefabId !== 'number' || !Number.isSafeInteger(prefabId) || prefabId <= 0) {
        setDropError('Could not place the prefab because it has no scene ID.');
        return;
      }

      setDropError(null);
      scene.instantiatePrefab(prefabId, folder).catch((error: unknown) => {
        setDropError(error instanceof Error ? error.message : 'Could not place the prefab.');
      });
    }
  }

  const [name, setName] = React.useState<string>('')

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (event) => {
    if (event.code === 'Escape') {
      folder.cancelNewItem()
      setName('');
    }
    else if (event.code === 'Enter' && name.length > 0 && !scene.sceneHistoryPending) {
      (
        async () => {
          switch (folder.newItemType) {
            case SceneItemType.SceneObject: {
              const node = await scene.addChild(undefined, name, folder)

              if (node) {
                scene.setSelected(node);
              }

              break;
            }

            case SceneItemType.ParticleSystem: {
              const props = new ParticleSystemProps();

              const node = await scene.addChild(
                { type: ComponentType.ParticleSystem, props },
                name,
                folder,
              );

              if (node) {
                scene.setSelected(node);
              }

              break;
            }

            case SceneItemType.Light: {
              const props = new LightProps();

              const node = await scene.addChild(
                { type: ComponentType.Light, props: props },
                name,
                folder,
              );

              if (node) {
                scene.setSelected(node);
              }

              break;
            }
          }

          folder.cancelNewItem()
          setName('');
        }
      )()
    }
  }

  const handleBlur = () => {
    folder.cancelNewItem();
    setName('');
  }

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    setName(event.target.value)
  }

  return (
    <div
      className={droppable ? styles.droppable : undefined}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      <SceneItem
        key={`${folder.id}:${folder.modifierNode?.id ?? folder.modifierNodeId}`}
        scene={scene}
        treeNode={folder}
        onSelect={onSelect}
        selected={folder === scene.selectedNode}
        // draggable={folder.wrapperId === undefined && folder.wrapperId === folder.topLevelWrapperId}
        draggable
        level={level}
      />
      <Modal show={dropError !== null} onHide={() => setDropError(null)} aria-label="Scene drop failed">
        <Modal.Header closeButton>
          <Modal.Title>Scene drop failed</Modal.Title>
        </Modal.Header>
        <Modal.Body>{dropError}</Modal.Body>
      </Modal>
      {
        folder.newItemType
          ? (
            <input
              type="text"
              value={name}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onBlur={handleBlur}
              autoFocus
            />
          )
          : null
      }
      {
        folder.children.map((i) => (
          <SceneFolder
            key={`${i.id}:${i.modifierNode?.id ?? i.modifierNodeId}`}
            scene={scene}
            folder={i}
            onSelect={onSelect}
            level={level + 1}
          />
        ))
      }
    </div>
  )
})

export default SceneFolder;
