import React from 'react';
import styles from './PortConnector.module.scss';
import type { InputPortInterface, OutputPortInterface } from '../Renderer/ShaderBuilder/Types';
import type { GraphInterface } from '../State/GraphInterface';

type PropsType = {
  graph: GraphInterface,
  port: InputPortInterface | OutputPortInterface,
}

const PortConnector: React.FC<PropsType> = ({ graph, port }) => {
  const drag = React.useRef<{ pointerId: number, output: OutputPortInterface } | null>(null);
  const input = 'edge' in port ? port : null;

  const handlePointerDown: React.PointerEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation();
    if (event.button !== 0 || drag.current) {
      return;
    }

    const output = 'edge' in port ? port.edge?.output : port;
    if (output) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, output };
    }
  };

  const handlePointerMove: React.PointerEventHandler<HTMLDivElement> = (event) => {
    if (drag.current?.pointerId === event.pointerId) {
      graph.setDragConnector({ port: drag.current.output, point: [event.clientX, event.clientY] });
    }
  };

  const clearDrag: React.PointerEventHandler<HTMLDivElement> = (event) => {
    if (drag.current?.pointerId === event.pointerId) {
      drag.current = null;
      graph.setDragConnector(null);
    }
  };

  const handlePointerUp: React.PointerEventHandler<HTMLDivElement> = (event) => {
    const active = drag.current;
    if (active?.pointerId !== event.pointerId) {
      return;
    }

    clearDrag(event);
    const target = document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-shader-input]');
    const node = graph.graph.fragment.nodes.find((node) => String(node.id) === target?.dataset.shaderNode);
    const destination = node?.inputPorts.find((port) => port.name === target?.dataset.shaderInput);
    if (destination === input || destination?.node === active.output.node) {
      return;
    }

    if (input?.edge) {
      graph.deleteEdge(input.edge);
    }
    if (destination && destination.edge?.output !== active.output) {
      if (destination.edge) {
        graph.deleteEdge(destination.edge);
      }
      graph.link(active.output, destination);
    }
  };

  return (
    <div
      className={styles.connectorWrapper}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onLostPointerCapture={clearDrag}
    >
      <div className={`${styles.connector} ${port.connected() ? styles.connected : ''}`} />
    </div>
  );
};

export default PortConnector;
