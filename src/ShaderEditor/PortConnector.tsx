import React from 'react';
import { observer } from 'mobx-react-lite';
import styles from './PortConnector.module.scss';
import type { InputPortInterface, OutputPortInterface } from '../Renderer/ShaderBuilder/Types';
import type { GraphInterface } from '../State/GraphInterface';
import { getPortColor } from './portColor';

type PropsType = {
  graph: GraphInterface,
  port: InputPortInterface | OutputPortInterface,
}

const PortConnector: React.FC<PropsType> = observer(({ graph, port }) => {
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

  const findInput = (x: number, y: number) => {
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-shader-input]');
    if (target) {
      const node = graph.graph.fragment.nodes.find((node) => String(node.id) === target.dataset.shaderNode);
      return node?.inputPorts.find((port) => port.name === target.dataset.shaderInput);
    }
  };

  const handlePointerMove: React.PointerEventHandler<HTMLDivElement> = (event) => {
    const active = drag.current;
    if (active?.pointerId === event.pointerId) {
      const destination = findInput(event.clientX, event.clientY);
      graph.setDragConnector({ port: active.output, point: [event.clientX, event.clientY] });
      graph.setWireDropTarget(
        destination && destination !== input && graph.canLink(active.output, destination, input ?? undefined)
          ? destination : null,
      );
    }
  };

  const clearDrag: React.PointerEventHandler<HTMLDivElement> = (event) => {
    if (drag.current?.pointerId === event.pointerId) {
      drag.current = null;
      graph.setDragConnector(null);
      graph.setWireDropTarget(null);
    }
  };

  const handlePointerUp: React.PointerEventHandler<HTMLDivElement> = (event) => {
    const active = drag.current;
    if (active?.pointerId !== event.pointerId) {
      return;
    }

    clearDrag(event);
    const destination = findInput(event.clientX, event.clientY);
    if (destination) {
      graph.link(active.output, destination, input ?? undefined);
    }
    else if (input?.edge) {
      graph.deleteEdge(input.edge);
    }
  };

  return (
    <div
      className={styles.connectorWrapper}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={clearDrag}
      onLostPointerCapture={clearDrag}
    >
      <div
        className={`${styles.connector} ${port.connected() ? styles.connected : ''}`}
        style={{ '--port-color': getPortColor(port.getDataType()) } as React.CSSProperties}
      />
    </div>
  );
});

export default PortConnector;
