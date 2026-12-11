import React from 'react';
import type { PSCurvePoint } from '../Renderer/ParticleSystem/Types';
import { observer } from 'mobx-react-lite';
import Canvas2d from '../ShaderEditor/Canvas2d';
import CurveRenderer, { Subpoint } from './CurveRenderer';
import type PSCurve from '../Renderer/Properties/PSCurve';
import { vec2 } from 'wgpu-matrix';
import { useStores } from '../State/store';

type PropsType = {
  value: PSCurve,
  isOverride: boolean,
  onCommit?: () => void,
  disabled?: boolean,
}

const CurveGraph: React.FC<PropsType> = observer(({
  value,
  isOverride,
  onCommit,
  disabled,
}) => {
  const { undoQueue } = useStores();
  const graphRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const renderer = React.useRef<CurveRenderer>(new CurveRenderer())
  const drag = React.useRef<{ point: PSCurvePoint, subpoint: Subpoint, pointerId: number, changed: boolean }>();

  React.useEffect(() => {
    renderer.current.updateCurve(value.points);
  }, [value.points])

  const handlePointerDown: React.PointerEventHandler<HTMLCanvasElement> = (event) => {
    const element = canvasRef.current;

    if (element && !disabled && !drag.current) {
      const canvasRect = element.getBoundingClientRect()
      const x = (event.clientX - canvasRect.left) / canvasRect.width;
      const y = 1 - (event.clientY - canvasRect.top) / canvasRect.height;

      const point = renderer.current.hitTest(x, y);

      if (point) {
        drag.current = { ...point, pointerId: event.pointerId, changed: false };
        element.setPointerCapture(event.pointerId);
      }
    }
  }

  const handlePointerMove: React.PointerEventHandler<HTMLCanvasElement> = (event) => {
    const element = canvasRef.current;

    const dragPoint = drag.current;
    if (element && !disabled && dragPoint?.pointerId === event.pointerId) {
      const x = event.clientX
      const y = event.clientY

      const canvasRect = element.getBoundingClientRect()

      const index = value.points.findIndex((p) => p.id === dragPoint.point.id);

      if (index !== -1) {
        let updatedPoint: PSCurvePoint;

        switch(dragPoint.subpoint) {
          case Subpoint.Main:
            updatedPoint = {
              ...value.points[index],
              x: Math.max(0, Math.min(1, (x - canvasRect.left) / canvasRect.width)),
              y: Math.max(0, Math.min(1, (canvasRect.height - (y - canvasRect.top)) / canvasRect.height)),
            };

            break;

          case Subpoint.LeftCtrl: {
            const leftCtrl = {
              x: Math.min(0, Math.max(0, Math.min(1, (x - canvasRect.left) / canvasRect.width)) - dragPoint.point.x),
              y: Math.max(
                0,
                Math.min(1, (canvasRect.height - (y - canvasRect.top)) / canvasRect.height),
              ) - dragPoint.point.y,
            }

            const length = vec2.length(vec2.create(dragPoint.point.rightCtrl.x, dragPoint.point.leftCtrl.y));
            const point = vec2.scale(vec2.normalize(vec2.create(-leftCtrl.x, -leftCtrl.y)), length);

            updatedPoint = {
              ...value.points[index],
              leftCtrl,
              rightCtrl: {
                x: point[0],
                y: point[1],
              },
            };
            break;
          }

          case Subpoint.RightCtrl: {
            const rightCtrl = {
              x: Math.max(0, Math.max(0, Math.min(1, (x - canvasRect.left) / canvasRect.width)) - dragPoint.point.x),
              y: Math.max(
                0,
                Math.min(1, (canvasRect.height - (y - canvasRect.top)) / canvasRect.height),
              ) - dragPoint.point.y,
            }

            const length = vec2.length(vec2.create(dragPoint.point.leftCtrl.x, dragPoint.point.rightCtrl.y));
            const point = vec2.scale(vec2.normalize(vec2.create(-rightCtrl.x, -rightCtrl.y)), length);

            updatedPoint = {
              ...value.points[index],
              leftCtrl: {
                x: point[0],
                y: point[1],
              },
              rightCtrl,
            };
            break;
          }
        }

        value.updatePoint(index, updatedPoint, isOverride, false);
        dragPoint.changed = true;
      }
    }
  }

  const finishDrag: React.PointerEventHandler<HTMLCanvasElement> = (event) => {
    const dragPoint = drag.current;
    if (dragPoint?.pointerId !== event.pointerId) {
      return;
    }
    drag.current = undefined;
    const element = canvasRef.current;
    if (element?.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId);
    }
    if (!dragPoint.changed) {
      return;
    }
    if (onCommit) {
      onCommit();
    } else {
      const index = value.points.findIndex((point) => point.id === dragPoint.point.id);
      if (index !== -1) {
        undoQueue.queue.push(() => { value.updatePoint(index, dragPoint.point, isOverride, true); });
      }
      value.setPoints(value.points.slice(), isOverride, true);
    }
  };

  return (
    <div ref={graphRef}>
      <Canvas2d
        ref={canvasRef}
        renderer2d={renderer.current}
        onPointerDownCapture={handlePointerDown}
        onPointerMoveCapture={handlePointerMove}
        onPointerUpCapture={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
      />
    </div>
  )
})

export default CurveGraph;
