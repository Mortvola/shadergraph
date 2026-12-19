import React from 'react';
import { isGameObject2D } from '../State/types';
import { useStores } from '../State/store';
import styles from './Inspector.module.scss'
import { observer } from 'mobx-react-lite';
import { ComponentType } from '../Renderer/Types';
import GameObject2D from './GameObject2d';
import ContextMenu from '../ContextMenu/ContextMenu';
import type { MenuItemLike } from '../ContextMenu/types';
import ParticleSystemProps from '../Renderer/ParticleSystem/ParticleSystemProps';
import AnimationPlayer from '../Animation/AnimationPlayer';
import { cameraProperties, meshProperties, probeProperties } from '../Properties/Components';
import LightProps from '../Renderer/Properties/LightProps';
import PopupButton from './PopupButton';
import Overrides from './Overrides';
import { Position } from './PopupWrapper';
import { type SceneObjectInterface } from '../Scene/Types/Types';
import { Trash2Icon } from 'lucide-react';
import Component from './Component';
import Header from './Header';

type PropsType = {
  sceneObject: SceneObjectInterface
}

const SceneObject: React.FC<PropsType> = observer(({
  sceneObject,
}) => {
  const store = useStores()

  const handleDragOver: React.DragEventHandler = (event) => {
    event.preventDefault();
    event.stopPropagation();

    if (
      event.dataTransfer.types[0] === 'application/project-item'
      && store.draggingItem
      && ['model', 'particle'].includes(store.draggingItem.type)
    ) {
      event.dataTransfer.dropEffect = 'link';
    }
    else {
      event.dataTransfer.dropEffect = 'none';
    }
  }

  const handleDrop: React.DragEventHandler = (event) => {
    event.preventDefault();
    event.stopPropagation();

    if (
      event.dataTransfer.types[0] === 'application/project-item'
      && store.draggingItem
      && ['model', 'particle'].includes(store.draggingItem.type)
      && store.draggingItem.itemId !== null
    ) {
      // switch (store.draggingItem.type) {
        // case 'model':
        //   sceneObject.items = [
        //     ...sceneObject.items,
        //     {
        //       item: {
        //         id: store.draggingItem.itemId,
        //         materials: {},
        //         toDescriptor: () => {
        //           return { type: ComponentType.Mesh, props: {} } }
        //         },
        //       type: ComponentType.Mesh,
        //     },
        //   ]
        //   sceneObject.save()
        //   break;
        // case 'particle':
        //   sceneObject.items = [
        //     ...sceneObject.items,
        //     { item: { id: store.draggingItem.itemId }, type: ComponentType.ParticleSystem },
        //   ]
        //   sceneObject.save()
        //   break;
      // }
    }
  }

  // const handleModelChange = (model: ModelItem) => {
    // runInAction(() => {
    //   const index = sceneObject.items.findIndex((item) => (item.item as ModelItem).id === model.id)

    //   if (index !== -1) {
    //     sceneObject.items = [
    //       ...sceneObject.items.slice(0, index),
    //       { item: model, type: ComponentType.Mesh },
    //       ...sceneObject.items.slice(index + 1),
    //     ]

    //     sceneObject.save()
    //   }
    // })
  // }

  // const handleDecalChange = (decal: DecalItem) => {
    // runInAction(() => {
    //   const index = sceneObject.items.findIndex((item) => item.item === decal)

    //   if (index !== -1) {
    //     sceneObject.items = [
    //       ...sceneObject.items.slice(0, index),
    //       { item: decal, type: ComponentType.Decal },
    //       ...sceneObject.items.slice(index + 1),
    //     ]

    //     sceneObject.save()
    //   }
    // })
  // }

  const componentTypeName = (type: ComponentType) => {
    switch (type) {
      case ComponentType.ReflectionProbe:
        return 'Reflection Probe';

      case ComponentType.AnimationPlayer:
        return 'Animation Player';

      case ComponentType.ParticleSystem:
        return 'Particle System';

      case ComponentType.Decal:
        return 'Decal';

      case ComponentType.Light:
        return 'Light';
    }

    return type;
  }

  const [showMenu, setShowMenu] = React.useState<{ x: number, y: number } | null>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);

  const handleAddClick = () => {
    if (!showMenu) {
      const element = buttonRef.current;

      if (element) {
        const rect = element.getBoundingClientRect();

        setShowMenu({ x: rect.left, y: rect.bottom })
      }
    }
  }

  const handleMenuClose = () => {
    setShowMenu(null);
  }

  const sceneNode = sceneObject.node;
  const canEditComponents = sceneNode && sceneObject.isTopLevel && !sceneNode.modifierNode;
  const componentEditPending = sceneNode?.scene.sceneHistoryPending;
  const hasShape = !!(sceneObject.components.Mesh || sceneObject.components.Cube);
  const menuItems = (): MenuItemLike[] => {
    if (!canEditComponents || componentEditPending) {
      return [];
    }
    return [
      { type: ComponentType.AnimationPlayer, name: 'Animation Player',
        create: () => new AnimationPlayer().toDescriptor(false) },
      { type: ComponentType.ReflectionProbe, name: 'Reflection Probe', create: () => probeProperties.decode() },
      { type: ComponentType.Camera, name: 'Camera', create: () => cameraProperties.decode() },
      { type: ComponentType.Mesh, name: 'Mesh', create: () => meshProperties.decode() },
      { type: ComponentType.Light, name: 'Light', create: () => new LightProps().toDescriptor() },
      {
        type: ComponentType.ParticleSystem, name: 'Particle System',
        create: () => new ParticleSystemProps().toDescriptor(false),
      },
    ].filter(({ type }) => !sceneObject.components[type]).map(({ type, name, create }) => ({
      name,
      disabled: type === ComponentType.Mesh && hasShape,
      description: type === ComponentType.Mesh && hasShape ? 'This object already has a Cube.' : undefined,
      action: async () => {
        const props = create();
        if (props) {
          await sceneNode.scene.setComponentPresence(sceneNode, type, props);
        }
      },
    }));
  };

  const renderComponent = (componentType: ComponentType) => (
    <div className={styles.item} key={componentType} >
      <div className={styles.componentTitle}>
        { componentTypeName(componentType) }
        {
          canEditComponents && componentType !== ComponentType.Transform
            ? (
              <button
                type="button"
                aria-label={`Remove ${componentTypeName(componentType)}`}
                disabled={componentEditPending}
                onClick={() => void sceneNode.scene.setComponentPresence(sceneNode, componentType, null)}
              >
                <Trash2Icon aria-hidden="true" />
              </button>
            )
            : null
        }
      </div>
      <Component
        componentType={componentType}
        component={sceneObject.components[componentType]}
        sceneNode={sceneObject.node!}
      />
    </div>
  )

  return (
    <div className={styles.sceneObject} onDragOver={handleDragOver} onDrop={handleDrop}>
      <div className={styles.title}>
        <Header header={sceneObject} sceneNode={sceneObject.node!} />
        <div>
          {canEditComponents && (
            <button
              type="button"
              ref={buttonRef}
              disabled={componentEditPending || (
                !!sceneObject.components[ComponentType.AnimationPlayer] && !!sceneObject.components[ComponentType.Light]
                && !!sceneObject.components[ComponentType.ParticleSystem]
                && !!sceneObject.components[ComponentType.ReflectionProbe]
                && !!sceneObject.components[ComponentType.Camera] && hasShape
              )}
              onClick={handleAddClick}
            >
              Add Component
            </button>
          )}
          {
            sceneObject.isPrefabInstanceRoot() && sceneObject.node
              ? (
                <PopupButton label="Overrides" position={Position.top}>
                  <Overrides root={sceneObject.node} />
                </PopupButton>
              )
              : null
          }
        </div>
      </div>
      <div>
        {
          isGameObject2D(sceneObject)
            ? <GameObject2D gameObject={sceneObject} />
            : (
              <>
                {
                  sceneObject.components[ComponentType.Transform] !== undefined
                    ? renderComponent(ComponentType.Transform)
                    : null
                }
                {
                  Object.keys(sceneObject.components).map((c) => {
                    if (c === ComponentType.Transform) {
                      return null
                    }

                    return renderComponent(c as ComponentType)
                  })
                }
              </>
            )
        }
      </div>
      {
        showMenu
          ? <ContextMenu menuItems={menuItems} x={showMenu.x} y={showMenu.y} onClose={handleMenuClose} />
          : null
      }
    </div>
  // <ModelTree />
  )
})

export default SceneObject;
