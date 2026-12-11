import { observer } from 'mobx-react-lite';
import React from 'react';
import type { RenderNodeInterface, DrawableComponentInterface} from '../../Renderer/Types';
import { isRenderNode } from '../../Renderer/Drawables/SceneNodes/RenderNode';
import { isDrawableComponent } from '../../Renderer/Drawables/SceneNodes/utils';
import MeshNode from './MeshNode';
import type ModelProjectItem from '../../Project/Types/ModelProjectItem';

type PropsType = {
  modelItem: ModelProjectItem,
  onChange: (model: ModelProjectItem) => void,
}

const ModelTree: React.FC<PropsType> = observer(({
  modelItem,
}) => {
  const [load, setLoad] = React.useState<{
    item: ModelProjectItem;
    result: { model: RenderNodeInterface } | { error: string };
  } | null>(null);
  const currentLoad = load?.item === modelItem ? load.result : null;
  const model = currentLoad && 'model' in currentLoad ? currentLoad.model : null;

  React.useEffect(() => {
    let active = true;
    const loadModel = async () => {
      try {
        const item = await modelItem.getItem();
        if (active) {
          if (!item) {
            throw new Error('Could not load the selected model.');
          }
          setLoad({ item: modelItem, result: { model: item.model } });
        }
      } catch (error) {
        if (active) {
          const message = error instanceof Error ? error.message : 'Could not load the selected model.';
          setLoad({ item: modelItem, result: { error: message } });
        }
      }
    };

    void loadModel();
    return () => { active = false; };
  }, [modelItem]);

  const handleMaterialAssignment = (node: DrawableComponentInterface, materialId: number) => {
    const materials: Record<string, number> = { ...modelItem.materials }

    materials[node.name] = materialId;

    // eslint-disable-next-line @stylistic/max-len
    // onChange({ id: modelItem.id, materials, toDescriptor: () => { return { id: -1, type: ComponentType.Mesh, props: {} } } })
  }

  const renderTree = () => {
    const elements: JSX.Element[] = [];

    if (model) {
      let key = 0;
      let stack: { level: number, node: RenderNodeInterface }[] = [{ level: 0, node: model }];

      while (stack.length > 0) {
        key += 1;

        const node = stack[0];
        stack = stack.slice(1);

        if (isDrawableComponent(node.node)) {
          elements.push(
            <MeshNode key={key} node={node.node} level={node.level} onMaterialAssignment={handleMaterialAssignment} />,
          )
        }
        else {
          elements.push(
            <div key={key} style={{ marginLeft: 16 * node.level }}>
              {node.node.name ? node.node.name : 'Unnamed'}
            </div>,
          )
        }

        if (isRenderNode(node.node)) {
          stack = node.node.nodes.map((n) => ({
            level: node.level + 1,
            node: n,
          }))
        }
      }
    }

    return elements;
  }

  const modelName = modelItem.name;

  return (
    <div>
      <div>{`Model: ${modelName}`}</div>
      {currentLoad === null && <div role="status">Loading model…</div>}
      {currentLoad && 'error' in currentLoad && <div role="alert">{currentLoad.error}</div>}
      {
        renderTree()
      }
    </div>
  )
})

export default ModelTree;
