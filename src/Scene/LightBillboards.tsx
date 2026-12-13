import React from 'react';
import { Lightbulb } from 'lucide-react';
import { mat4, vec4, type Mat4 } from 'wgpu-matrix';
import type Renderer from '../Renderer/Renderer';
import type Light from '../Renderer/Drawables/Light';
import { ComponentType, type TransformPropsInterface } from '../Renderer/Types';
import type SceneNode from './Types/SceneNode';
import type { SceneInterface } from './Types/Types';
import styles from './Scene.module.scss';

type Marker = { light: Light; id: number; x: number; y: number };
type Position = [number, number, number];
type Drag = {
  pointerId: number;
  node: SceneNode;
  x: number;
  y: number;
  width: number;
  height: number;
  start: Position;
  clipPosition: ReturnType<typeof vec4.create>;
  clipToLocal: Mat4;
};

export default function LightBillboards({ renderer, scene }: { renderer: Renderer; scene: SceneInterface }) {
  const [markers, setMarkers] = React.useState<Marker[]>([]);

  const overlay = React.useRef<HTMLDivElement>(null);
  const projection = React.useRef<Mat4>();
  const drag = React.useRef<Drag>();
  const markerIds = React.useRef(new WeakMap<Light, number>());
  const nextMarkerId = React.useRef(0);

  React.useEffect(() => renderer.addFrameListener((viewProjection) => {
    projection.current = viewProjection;
    const next: Marker[] = [];
    for (const light of renderer.scene.lights) {
      const [x, y, z, w] = vec4.transformMat4(light.worldPosition, viewProjection);
      if (w > 0 && z >= 0 && z <= w && Math.abs(x) <= w && Math.abs(y) <= w) {
        let id = markerIds.current.get(light);
        if (id === undefined) {
          id = nextMarkerId.current++;
          markerIds.current.set(light, id);
        }
        next.push({ light, id, x: (1 + x / w) * 50, y: (1 - y / w) * 50 });
      }
    }

    setMarkers((previous) => previous.length === next.length
      && previous.every(({ id, x, y }, index) => id === next[index].id && x === next[index].x && y === next[index].y)
      ? previous
      : next);
  }), [renderer]);

  React.useEffect(() => () => {
    if (drag.current) {
      const { node, start } = drag.current;
      drag.current = undefined;
      scene.finishTransformPosition(node, start);
    }
  }, [scene]);

  function findNode(light: Light) {
    const pending = scene.root ? [scene.root] : [];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (node.renderNode === light.renderNode) {
        return node;
      }
      pending.push(...node.children);
    }
  }

  function startDrag(event: React.PointerEvent<HTMLButtonElement>, light: Light) {
    if (event.button !== 0 || drag.current || scene.sceneHistoryPending || !overlay.current || !projection.current) {
      return;
    }
    const node = findNode(light);
    const transform = node?.sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
    if (!node || !transform) {
      return;
    }

    const bounds = overlay.current.getBoundingClientRect();
    if (!bounds.width || !bounds.height) {
      return;
    }
    const [x, y, z] = transform.translate.get();
    const clipPosition = vec4.transformMat4(light.worldPosition, projection.current);
    const parent = node.renderNode.parentNode;
    const localToClip = parent ? mat4.multiply(projection.current, parent.transform) : projection.current;

    scene.finishPropertyEdits();
    scene.setSelected(node);
    drag.current = {
      pointerId: event.pointerId,
      node,
      x: event.clientX,
      y: event.clientY,
      width: bounds.width,
      height: bounds.height,
      start: [x, y, z],
      clipPosition,
      clipToLocal: mat4.inverse(localToClip),
    };
    overlay.current.setPointerCapture(event.pointerId);
    event.stopPropagation();
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!dx && !dy) {
      scene.setTransformPosition(current.node, current.start);
      return;
    }

    // Preserve clip-space depth so the light moves in its original screen-parallel plane.
    const [x, y, z, w] = current.clipPosition;
    const clip = vec4.create(x + 2 * dx / current.width * w, y - 2 * dy / current.height * w, z, w);
    const [localX, localY, localZ, localW] = vec4.transformMat4(clip, current.clipToLocal);
    scene.setTransformPosition(current.node, [localX / localW, localY / localW, localZ / localW]);
  }

  function finishDrag(event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) {
      return;
    }
    if (!cancelled) {
      moveDrag(event);
    }
    drag.current = undefined;
    scene.finishTransformPosition(current.node, cancelled ? current.start : undefined);
    event.stopPropagation();
  }

  return (
    <div
      className={styles.lightBillboards}
      ref={overlay}
      onPointerMove={moveDrag}
      onPointerUp={(event) => finishDrag(event, false)}
      onPointerCancel={(event) => finishDrag(event, true)}
      onLostPointerCapture={(event) => finishDrag(event, true)}
      onWheel={(event) => { if (drag.current) event.stopPropagation(); }}
    >
      {markers.map(({ light, id, x, y }) => (
        <button
          className={styles.lightBillboard}
          key={id}
          type="button"
          aria-label="Scene light"
          style={{ left: `${x}%`, top: `${y}%` }}
          onPointerDown={(event) => startDrag(event, light)}
          onClick={() => {
            const node = findNode(light);
            if (node) scene.setSelected(node);
          }}
        >
          <Lightbulb size={16} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
