import React from 'react';
import { Lightbulb } from 'lucide-react';
import { vec4, type Mat4 } from 'wgpu-matrix';
import type Renderer from '../Renderer/Renderer';
import type Light from '../Renderer/Drawables/Light';
import useViewportDrag from './useViewportDrag';
import type { SceneInterface } from './Types/Types';
import styles from './Scene.module.scss';

type Marker = { light: Light; id: number; x: number; y: number };
export default function LightBillboards({ renderer, scene }: { renderer: Renderer; scene: SceneInterface }) {
  const [markers, setMarkers] = React.useState<Marker[]>([]);

  const overlay = React.useRef<HTMLDivElement>(null);
  const projection = React.useRef<Mat4>();
  const { startDrag, isDragging, pointerHandlers } = useViewportDrag(scene);
  const markerIds = React.useRef(new WeakMap<Light, number>());
  const nextMarkerId = React.useRef(0);

  React.useEffect(() => renderer.addFrameListener((viewProjection) => {
    projection.current = viewProjection;
    const next: Marker[] = [];
    for (const light of renderer.scene.getLights()) {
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

  function findNode(light: Light) {
    const pending = scene.root ? [scene.root] : [];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (node.renderNode === light.renderNode) {
        return node;
      }
      pending.push(...node.children);
    }
  }

  return (
    <div
      className={styles.lightBillboards}
      ref={overlay}
      {...pointerHandlers}
      onWheel={(event) => { if (isDragging()) event.stopPropagation(); }}
    >
      {markers.map(({ light, id, x, y }) => (
        <button
          className={styles.lightBillboard}
          key={id}
          type="button"
          aria-label="Scene light"
          style={{ left: `${x}%`, top: `${y}%` }}
          onPointerDown={(event) => {
            const node = findNode(light);
            if (event.button === 0 && node && overlay.current && projection.current && !isDragging()) {
              scene.setSelected(node);
              startDrag(event, overlay.current, node, projection.current, light.worldPosition);
            }
          }}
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
