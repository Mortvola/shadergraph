import React from 'react';
import styles from './Node.module.scss';
import type { GraphInterface } from '../State/GraphInterface';
import type { OutputPortInterface} from '../Renderer/ShaderBuilder/Types';
import { convertType } from '../Renderer/ShaderBuilder/Types';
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

  return (
    <div
      ref={portRef}
      className={`${styles.port} ${styles.output}`}
    >
      {
        !hideName
          ? <div>{ `${port.name} (${convertType(port.getDataType())})` }</div>
          : <div>{ convertType(port.getDataType()) }</div>
      }
      <PortConnector graph={graph} port={port} />
    </div>
  )
})

export default NodeOutputPort;
