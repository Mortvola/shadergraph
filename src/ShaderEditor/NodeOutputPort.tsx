import React from 'react';
import { Eye } from 'lucide-react';
import styles from './Node.module.scss';
import type { GraphInterface } from '../State/GraphInterface';
import type { OutputPortInterface} from '../Renderer/ShaderBuilder/Types';
import { convertType, getPreviewWidth } from '../Renderer/ShaderBuilder/Types';
import { observer } from 'mobx-react-lite';
import PortConnector from './PortConnector';

type PropsType = {
  graph: GraphInterface,
  port: OutputPortInterface,
  hideName?: boolean,
  translate?: { x: number, y: number },
  scale?: number,
  origin?: { x: number, y: number },
}

const NodeOutputPort: React.FC<PropsType> = observer(({
  graph,
  port,
  hideName = false,
  translate = { x: 0, y: 0},
  scale = 1,
  origin = { x: 0, y: 0},
}) => {
  const portRef = React.useRef<HTMLDivElement | null>(null);

  React.useLayoutEffect(() => {
    const element = portRef.current;

    if (!element) {
      return;
    }

    const updatePosition = () => {
      const rect = element.getBoundingClientRect();

      port.offsetX = rect.right - ((port.node.position!.x + translate.x) * scale + (origin.x - origin.x * scale));
      port.offsetY = rect.top + rect.height / 2 - ((port.node.position!.y + translate.y) * scale
        + (origin.y - origin.y * scale));
    };

    updatePosition();
    const node = element.closest(`.${styles.node}`);
    if (node) {
      const observer = new ResizeObserver(updatePosition);
      observer.observe(node);
      return () => observer.disconnect();
    }
  }, [origin.x, origin.y, port, scale, translate.x, translate.y]);

  const type = port.getDataType();
  const previewLabel = `Preview inline ${port.node.getName() || 'Value'}.${port.name}`;

  return (
    <div
      ref={portRef}
      className={`${styles.port} ${styles.output}`}
    >
      {
        !hideName
          ? <div>{ `${port.name} (${convertType(type)})` }</div>
          : <div>{ convertType(type) }</div>
      }
      {getPreviewWidth(type) > 0 && (
        <button
          type="button"
          className={styles.previewOutput}
          aria-label={previewLabel}
          title={previewLabel}
          aria-pressed={graph.previewOutput === port}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            graph.setPreviewOutput(graph.previewOutput === port ? null : port);
          }}
        >
          <Eye size={14} aria-hidden="true" />
        </button>
      )}
      <PortConnector graph={graph} port={port} />
    </div>
  )
})

export default NodeOutputPort;
