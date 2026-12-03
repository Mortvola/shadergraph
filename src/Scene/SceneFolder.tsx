import React from 'react';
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

  const handleDragOver: React.DragEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    if ((
      event.dataTransfer.types[0] === 'application/scene-item'
      && scene.draggingNode
      && scene.draggingNode.isTopLevel
      && scene.draggingNode.parent
      && scene.draggingNode.parent !== folder
      && scene.draggingNode !== folder
      && !folder.isAncestor(scene.draggingNode)
    )) {
      event.dataTransfer.dropEffect = 'move';
      setDroppable(true);
    } else if ((
      event.dataTransfer.types[0] === 'application/project-item'
      && store.draggingItem?.type === ProjectItemType.TreeNode
    )) {
      event.dataTransfer.dropEffect = 'link';
      setDroppable(true);
    }
    else {
      event.dataTransfer.dropEffect = 'none';
      setDroppable(false);
    }
  }

  const handleDragLeave = () => {
    setDroppable(false);
  }

  const handleDrop: React.DragEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    if (droppable) {
      if (event.dataTransfer.types[0] === 'application/scene-item') {
        if (scene.draggingNode) {
          setDropError(null);
          scene.draggingNode.reparent(folder).catch((error: unknown) => {
            setDropError(error instanceof Error ? error.message : 'Could not move the scene node.');
          });
        }
      }
      else if (
        event.dataTransfer.types[0] === 'application/project-item'
        && store.draggingItem?.type === ProjectItemType.TreeNode
      ) {
        const item = store.draggingItem;

        if (item.itemId === null) {
          throw new Error('itemId is null')
        }

        setDropError(null);
        scene.instantiatePrefab(item.itemId, folder).catch((error: unknown) => {
          setDropError(error instanceof Error ? error.message : 'Could not place the prefab.');
        });
      }

      setDroppable(false);
    }
  }

  const [name, setName] = React.useState<string>('')

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (event) => {
    if (event.code === 'Escape') {
      folder.cancelNewItem()
      setName('');
    }
    else if (event.code === 'Enter' && name.length > 0) {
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
      {dropError && <div role="alert">{dropError}</div>}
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
