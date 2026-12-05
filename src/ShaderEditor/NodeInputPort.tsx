import React from 'react';
import styles from './Node.module.scss';
import type { InputPortInterface} from '../Renderer/ShaderBuilder/Types';
import { convertType, getLength } from '../Renderer/ShaderBuilder/Types';
import { useStores } from '../State/store';
import { observer } from 'mobx-react-lite';
import SimpleVector from './SimpleValues/SimpleVector';
import SimpleUV from './SimpleValues/SimpleUV';
import SimpleFloat from './SimpleValues/SimpleFloat';
import type { GraphInterface } from '../State/GraphInterface';
import PortConnector from './PortConnector';

type PropsType = {
  graph: GraphInterface,
  port: InputPortInterface,
  translate?: { x: number, y: number },
  scale?: number,
  origin?: { x: number, y: number },
}

const NodeInputPort: React.FC<PropsType> = observer(({
  graph,
  port,
  translate = { x: 0, y: 0},
  scale = 1,
  origin = { x: 0, y: 0},
}) => {
  const store = useStores();
  const portRef = React.useRef<HTMLDivElement | null>(null);

  React.useLayoutEffect(() => {
    const element = portRef.current;

    if (element) {
      const rect = element.getBoundingClientRect();

      port.offsetX = rect.left - ((port.node.position!.x + translate.x) * scale + (origin.x - origin.x * scale))
      port.offsetY = rect.top + (
        rect.height / 2) - ((port.node.position!.y + translate.y) * scale + (origin.y - origin.y * scale)
      )
    }
  }, [origin.x, origin.y, port, scale, translate.x, translate.y]);

  const handleValueChange = () => {
    if (store.graph && store.previewModeler.model) {
      const drawable = store.previewModeler.getDrawableNode(store.previewModeler.model);
      drawable?.material.setPropertyValues(
        GPUShaderStage.FRAGMENT, [{ name: port.constantName, value: port.value!, builtin: false }],
      )
    }
  }

  const simpleValue = () => {
    if (port.value !== null && port.value !== undefined) {
      switch (port.value.dataType) {
        case 'float':
          return <SimpleFloat graph={graph} value={port.value} onChange={handleValueChange} />

        case 'vec2f':
        case 'vec3f':
        case 'vec4f':
          return Array.isArray(port.value.value)
          ? (
            <SimpleVector
              value={port.value.value as number[]}
              length={getLength(port.value.dataType)}
              onChange={handleValueChange}
            />
          )
          : null
        case 'uv':
          return <SimpleUV />
      }
    }

    return null;
  }

  const defaultValue = port.edge ? null : simpleValue();

  return (
    <div
      ref={portRef}
      className={`${styles.port} ${styles.input}`}
      data-wire-drop-target={graph.wireDropTarget === port || undefined}
      data-shader-node={port.node.id}
      data-shader-input={port.name}
    >
      <PortConnector graph={graph} port={port} />
      <div>{ `${port.name} (${convertType(port.getDataType())})` }</div>
      {
        defaultValue && <div className={styles.defaults}>{defaultValue}</div>
      }
    </div>
  )
})

export default NodeInputPort;
