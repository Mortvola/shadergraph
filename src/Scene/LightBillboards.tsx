import React from 'react';
import { Lightbulb } from 'lucide-react';
import { observer } from 'mobx-react-lite';
import { vec4, type Mat4 } from 'wgpu-matrix';
import type Renderer from '../Renderer/Renderer';
import type Light from '../Renderer/Drawables/Light';
import useViewportDrag from './useViewportDrag';
import { projectSpotLightGuide } from './spotLightGuide';
import useSpotLightDrag from './useSpotLightDrag';
import type { SceneInterface } from './Types/Types';
import styles from './Scene.module.scss';

type Marker = { light: Light; id: number; x: number; y: number };
type SpotGuide = NonNullable<ReturnType<typeof projectSpotLightGuide>> & { light: Light };

const spotHandleLabels = {
  inner: 'Drag inner cone radius',
  outer: 'Drag outer cone radius',
  aim: 'Drag spot light direction',
};
const LightBillboards = observer(function LightBillboards(
  { renderer, scene }: { renderer: Renderer; scene: SceneInterface },
) {
  const [markers, setMarkers] = React.useState<Marker[]>([]);
  const [spotGuide, setSpotGuide] = React.useState<SpotGuide>();
  const currentGuide = React.useRef<SpotGuide>();

  const overlay = React.useRef<HTMLDivElement>(null);
  const projection = React.useRef<Mat4>();
  const { startDrag, isDragging, pointerHandlers } = useViewportDrag(scene);
  const spotDrag = useSpotLightDrag(scene);
  const { currentHandle } = spotDrag;
  const dragHandlers = () => currentHandle() ? spotDrag.pointerHandlers : pointerHandlers;
  const markerIds = React.useRef(new WeakMap<Light, number>());
  const nextMarkerId = React.useRef(0);
  const selectedNode = scene.selectedNode?.renderNode;

  React.useEffect(() => renderer.addFrameListener(({ viewProjection }) => {
    projection.current = viewProjection;
    const next: Marker[] = [];
    const selectedNode = scene.selectedNode?.renderNode;
    let nextGuide: SpotGuide | undefined;
    for (const light of renderer.scene.getLights()) {
      if (selectedNode && light.renderNode === selectedNode && light.props.lightType === 'spot') {
        const guide = projectSpotLightGuide(light, viewProjection, currentHandle(light));
        if (guide) nextGuide = { ...guide, light };
      }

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
    currentGuide.current = nextGuide;
    setSpotGuide((previous) => previous && nextGuide && previous.light === nextGuide.light
      && previous.outer === nextGuide.outer && previous.inner === nextGuide.inner && previous.axis === nextGuide.axis
      && previous.handles.length === nextGuide.handles.length
      && previous.handles.every((handle, index) => {
        const nextHandle = nextGuide.handles[index];
        return handle.kind === nextHandle.kind && handle.x === nextHandle.x && handle.y === nextHandle.y;
      }) ? previous : nextGuide);
  }), [renderer, scene, currentHandle]);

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
      onPointerMove={(event) => dragHandlers().onPointerMove(event)}
      onPointerUp={(event) => dragHandlers().onPointerUp(event)}
      onPointerCancel={(event) => dragHandlers().onPointerCancel(event)}
      onLostPointerCapture={(event) => dragHandlers().onLostPointerCapture(event)}
      onWheel={(event) => { if (isDragging() || currentHandle()) event.stopPropagation(); }}
    >
      {spotGuide && (
        <svg className={styles.spotLightGuide} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className={styles.spotLightOuterCone} d={spotGuide.outer} />
          <path className={styles.spotLightInnerCone} d={spotGuide.inner} />
          <path className={styles.spotLightAxis} d={spotGuide.axis} />
        </svg>
      )}
      {spotGuide?.handles.map((handle) => {
        const nearby = (point: { x: number; y: number }) =>
          Math.abs(point.x - handle.x) < 2.5 && Math.abs(point.y - handle.y) < 3;
        const crowded = spotGuide.handles.some((other) => other !== handle && nearby(other))
          || markers.some((marker) => marker.light === spotGuide.light && nearby(marker));
        return (
          <button
            key={handle.kind}
            type="button"
            className={styles.spotLightHandle}
            data-handle={handle.kind}
            aria-label={spotHandleLabels[handle.kind]}
            title={spotHandleLabels[handle.kind]}
            style={{
              left: `${handle.x}%`, top: `${handle.y}%`,
              marginLeft: crowded ? (handle.kind === 'inner' ? -17 : handle.kind === 'outer' ? 17 : 0) : 0,
              marginTop: crowded && handle.kind === 'aim' ? -17 : 0,
            }}
            onPointerDown={(event) => {
              const latest = currentGuide.current;
              const active = latest?.handles.find(({kind}) => kind === handle.kind);
              const node = scene.selectedNode;
              if (latest && active && node?.renderNode === latest.light.renderNode && overlay.current
                  && projection.current && !isDragging()) {
                spotDrag.startDrag(event, overlay.current, node, latest.light, active, projection.current);
              }
            }}
          />
        );
      })}
      {markers.map(({ light, id, x, y }) => (
        <button
          className={styles.lightBillboard}
          key={id}
          type="button"
          aria-label="Scene light"
          aria-pressed={selectedNode !== undefined && light.renderNode === selectedNode}
          style={{ left: `${x}%`, top: `${y}%` }}
          onPointerDown={(event) => {
            const node = findNode(light);
            if (event.button === 0 && node && overlay.current && projection.current && !isDragging() && !currentHandle()) {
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
});

export default LightBillboards;
