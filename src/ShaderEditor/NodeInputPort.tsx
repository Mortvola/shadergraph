import React from 'react';
import styles from './Node.module.scss';
import type { InputPortInterface} from '../Renderer/ShaderBuilder/Types';
import { convertType, getLength, getPreviewWidth } from '../Renderer/ShaderBuilder/Types';
import { useStores } from '../State/store';
import { observer } from 'mobx-react-lite';
import SimpleVector from './SimpleValues/SimpleVector';
import SimpleUV from './SimpleValues/SimpleUV';
import SimpleFloat from './SimpleValues/SimpleFloat';
import type { GraphInterface } from '../State/GraphInterface';
import PortConnector from './PortConnector';
import DynamicNumericInput from '../Renderer/ShaderBuilder/Ports/DynamicNumericInput';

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
    graph.changed = true;
    graph.refreshInlinePreview();
    const value = port.getDefaultValue();
    if (value && store.graph && store.previewModeler.model) {
      const drawable = store.previewModeler.getDrawableNode(store.previewModeler.model);
      if (port.node.type === 'Display' && port.name === 'normal' && Array.isArray(value.value)) {
        const [x, y, z] = value.value;
        const mapped = x !== 0 || y !== 0 || z !== 1;
        if (graph.previewCompiling || mapped !== !!drawable?.material.pipeline.settings.tangents) {
          void graph.applyMaterial();
          return;
        }
      }
      drawable?.material.setPropertyValues(
        GPUShaderStage.FRAGMENT, [{ name: port.constantName, value, builtin: false }],
      )
    }
  }

  const simpleValue = () => {
    if (port.value !== null && port.value !== undefined) {
      switch (port.value.dataType) {
        case 'float':
          return <SimpleFloat value={port.value} onChange={handleValueChange} />

        case 'vec2f':
        case 'vec3f':
        case 'vec4f':
          return Array.isArray(port.value.value)
          ? (
            <SimpleVector
              value={port.value.value as number[]}
              length={getLength(port instanceof DynamicNumericInput ? port.getDataType() : port.value.dataType)}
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
  const resolvedWidth = getPreviewWidth(port.getDataType());
  const incomingWidth = port.edge && (port instanceof DynamicNumericInput || port.getFixedNumericType())
    ? getPreviewWidth(port.edge.getDataType())
    : resolvedWidth;
  const conversion = incomingWidth > 0 && incomingWidth !== resolvedWidth
    ? `${incomingWidth} → ${resolvedWidth}`
    : null;
  const conversionDetail = incomingWidth > resolvedWidth
    ? `Uses ${'XYZW'.slice(0, resolvedWidth)}.`
    : incomingWidth === 1
      ? 'Repeats the scalar in each component.'
      : resolvedWidth === 4 ? 'Fills missing components with zero except W, which is one.' : 'Fills missing components with zero.';

  return (
    <div className={styles.inputRow}>
      {defaultValue && (
        <div
          className={styles.defaults}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {defaultValue}
        </div>
      )}
      <div
        ref={portRef}
        className={`${styles.port} ${styles.input}`}
        data-wire-drop-target={graph.wireDropTarget === port || undefined}
        data-shader-node={port.node.id}
        data-shader-input={port.name}
      >
        <PortConnector graph={graph} port={port} />
        <div>{ `${port.label} (${convertType(port.getDataType())})` }</div>
        {conversion && (
          <span
            className={styles.portConversion}
            title={`${conversion} components. ${conversionDetail}`}
          >
            {conversion}
          </span>
        )}
      </div>
    </div>
  )
})

export default NodeInputPort;
