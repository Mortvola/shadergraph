import { placementLayers } from '../Properties/Inheritance';
import React from 'react';
import styles from './Overrides.module.scss';
import PopupButton from './PopupButton';
import { Position } from './PopupWrapper';
import OverrideConnection from './OverrideConnection';
import type SceneNode from '../Scene/Types/SceneNode';
import { observer } from 'mobx-react-lite';
import ComponentComparison from './ComponentComparison';
import HeaderComparison from './HeaderComparison';
import { ComponentType } from '../Renderer/Types';

type PropsType = {
  root: SceneNode,
}

const Overrides: React.FC<PropsType> = observer(({
  root,
}) => {
  const renderTree = () => {
    const connections: React.ReactNode[] = [];

    if (root.modifierNode !== undefined) {
      type StackEntry = { node: SceneNode, level: number }
      let stack: StackEntry[] = [{ node: root, level: 0 }];

      while (stack.length > 0) {
        const { node, level } = stack[0];
        stack = stack.slice(1)

        let fontWeight: string | undefined = undefined

        const layer = placementLayers(node).find(({ entry }) => entry.modifier === root.modifierNode);
        const pathId = layer?.pathId ?? `attached-${node.actualSceneId}-${node.actualNodeId}`;
        const mod = layer && root.modifierNode.modifications.get(layer.pathId);

        if (mod?.sceneObject.name !== undefined) {
          fontWeight = 'bold'
        }

        if (node.parentModifierNode && node.isTopLevel) {
          connections.push(
            <PopupButton
              key={pathId}
              className={styles.overridesButton}
              label={node.sceneObject.name.get()}
              position={Position.left}
              style={{ marginLeft: `${level}rem`, fontWeight: 'bold' }}
            >
              <OverrideConnection connection={node} />
            </PopupButton>,
          )
        } else if (mod?.sceneObject.name !== undefined) {
          const baseObject = node.scene.getInheritedObject(node)

          if (baseObject !== undefined) {
            connections.push(
              <PopupButton
                key={`${pathId}:Self`}
                className={styles.overridesButton}
                label={node.sceneObject.name.get()}
                position={Position.left}
                style={{ marginLeft: `${level}rem`, fontWeight: 'bold' }}
              >
                <HeaderComparison sceneNode={node} baseObject={baseObject} object={node.sceneObject} />
              </PopupButton>,
            )
          }
        } else {
          connections.push(
            <div
              key={pathId}
              style={{ marginLeft: `${level}rem`, fontWeight }}
            >
              {node.sceneObject.name.get()}
            </div>,
          )
        }

        if (mod) {
          for (const componentType of Object.keys(mod.sceneObject)) {
            if (componentType !== ComponentType.Self) {
              const component = node.sceneObject.components[componentType]

              if (component !== undefined) {
                const baseObject = node.scene.getInheritedObject(node)
                const baseComponent = baseObject?.components[componentType]

                if (baseComponent !== undefined) {
                  connections.push(
                    <PopupButton
                      key={`${pathId}:${componentType}`}
                      className={styles.overridesButton}
                      label={componentType}
                      position={Position.left}
                      style={{ marginLeft: `${level + 1}rem`, fontWeight: 'bold' }}
                    >
                      <ComponentComparison
                        sceneNode={node}
                        componentType={componentType as ComponentType}
                        baseComponent={baseComponent}
                        component={component}
                      />
                    </PopupButton>,
                  )
                }
              }
            }
          }
        }

        const children: StackEntry[] = node.children.map((child) => ({
          node: child, level: level + 1,
        }))

        stack = [
          ...children,
          ...stack,
        ]
      }
    }

    return connections;
  }

  return (
    <div className={styles.layout}>
      {/* <div>{node.nodeObject.header.name.get()}</div> */}
      <div className={styles.body}>
        {
          // overrides.map((object) => (
          //   <div>
          //     <div key={object.object.node?.id}>{object.object.header.name.get()}</div>
          //     <div className={styles.overrides}>
          //       {
          //         object.overrides.map((override) => {
          //           if (isPropertyOverride(override)) {
          //             return (
          //               <PopupButton
          //                 className={styles.overridesButton}
          //                 label={override.property.name}
          //                 position={Position.left}
          //               >
          //                 <OverrideComparison property={override.property} />
          //               </PopupButton>
          //             )
          //           }

          //           return null
          //         })
          //       }
          //     </div>
          //   </div>
          // ))
        }
        {
          // node.connectionOverrides.map((node) => (
          //   <PopupButton
          //     className={styles.overridesButton}
          //     label={node.nodeObject.header.name.get()}
          //     position={Position.left}
          //   >
          //     <OverrideConnection connection={node} />
          //   </PopupButton>
          // ))
        }
        {
          renderTree()
        }
      </div>
      <div className={styles.footer}>
        <button>Revert All</button>
        <button>Apply All</button>
      </div>
    </div>
  )
})

export default Overrides;
