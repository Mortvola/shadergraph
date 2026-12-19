import React from 'react';
import ProbeBounds from './ProbeBounds';
import { Lightbulb, Star, Video } from 'lucide-react';
import { observer } from 'mobx-react-lite';
import { vec4 } from 'wgpu-matrix';
import type { SubmittedView } from '../Renderer/RenderView';
import type SceneNode from './Types/SceneNode';
import type Renderer from '../Renderer/Renderer';
import type Light from '../Renderer/Drawables/Light';
import useViewportDrag from './useViewportDrag';
import { CameraGuide, type CameraPaths } from './cameraGuide';
import { projectPoint } from './guideProjection';
import { projectSpotLightGuide } from './spotLightGuide';
import useSpotLightDrag from './useSpotLightDrag';
import type { SceneInterface } from './Types/Types';
import styles from './Scene.module.scss';

type Marker = { id: number; x: number; y: number; offset: number } & (
  | { light: Light; camera?: never }
  | { camera: SceneNode; light?: never; inactive: boolean }
);

function cameraPosition(node: SceneNode, out = vec4.create()) {
  const world = node.renderNode.transform;
  return vec4.set(world[12], world[13], world[14], 1, out);
}

function findNode(scene: SceneInterface, marker: Marker) {
  if (marker.camera) return scene.cameraPlacements.has(marker.camera) ? marker.camera : undefined;
  const light = marker.light;
  const pending = scene.root ? [scene.root] : [];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.renderNode === light.renderNode) {
      return node;
    }
    pending.push(...node.children);
  }
}

const cameraIcon = <Video size={16} aria-hidden="true" />;
const lightIcon = <Lightbulb size={16} aria-hidden="true" />;

// Unchanged placements keep the same marker identity when another object moves.
const MarkerButton = observer(function MarkerButton({ marker, isDefault, selected, activate }: {
  marker: Marker;
  isDefault: boolean;
  selected: boolean;
  activate: (marker: Marker, event?: React.PointerEvent) => void;
}) {
  const { camera, x, y, offset } = marker;
  const title = camera
    ? [camera.sceneObject.name.get(), isDefault ? 'Default camera' : 'Camera', marker.inactive && 'Inactive']
      .filter(Boolean).join(' · ')
    : 'Scene light';
  return (
    <button
      className={styles.sceneMarker}
      type="button"
      data-kind={camera ? 'camera' : 'light'}
      data-inactive={camera && marker.inactive}
      aria-label={title}
      aria-pressed={selected}
      title={title}
      style={{ left: `${x}%`, top: `${y}%`, marginLeft: offset }}
      onPointerDown={event => activate(marker, event)}
      onClick={() => activate(marker)}
    >
      {camera ? cameraIcon : lightIcon}
      {isDefault && <Star className={styles.defaultCamera} size={13} fill="currentColor" aria-hidden="true" />}
    </button>
  );
});

const CameraFrustum = observer(function CameraFrustum({ renderer, node }: { renderer: Renderer; node: SceneNode }) {
  const [paths, setPaths] = React.useState<CameraPaths>();
  const camera = node.cameraRuntime;
  React.useLayoutEffect(() => {
    setPaths(undefined);
    if (!camera) return;
    const guide = new CameraGuide();
    let previous: CameraPaths | undefined;
    return renderer.addFrameListener(frame => {
      const next = guide.project(camera, frame);
      if (previous !== next) setPaths(next);
      previous = next;
    });
  }, [renderer, camera]);

  if (!paths) return null;
  return (
    <svg className={styles.cameraFrustum} data-inactive={!node.active} viewBox="0 0 100 100"
      preserveAspectRatio="none" aria-hidden="true">
      <path data-plane="near" d={paths.near} />
      <path data-plane="far" d={paths.far} />
      <path d={paths.sides} />
      {paths.rays && <path className={styles.cameraRays} d={paths.rays} />}
      <path className={styles.cameraUp} d={paths.up} />
    </svg>
  );
});

type SpotGuide = NonNullable<ReturnType<typeof projectSpotLightGuide>> & { light: Light };

const spotHandleLabels = {
  inner: 'Drag inner cone radius',
  outer: 'Drag outer cone radius',
  aim: 'Drag spot light direction',
};
const SceneOverlay = observer(function SceneOverlay(
  { renderer, scene }: { renderer: Renderer; scene: SceneInterface },
) {
  const root = scene.root;
  const [markers, setMarkers] = React.useState<Marker[]>([]);
  const lastMarkers = React.useRef(markers);
  const scratch = React.useMemo(() => ({
    clip: vec4.create(), point: { x: 0, y: 0 }, lights: new Map<Light['renderNode'], Marker>(),
  }), []);
  const [spotGuide, setSpotGuide] = React.useState<SpotGuide>();
  const currentGuide = React.useRef<SpotGuide>();

  const overlay = React.useRef<HTMLDivElement>(null);
  const submitted = React.useRef<SubmittedView>();
  const { startDrag, isDragging, pointerHandlers } = useViewportDrag(scene);
  const spotDrag = useSpotLightDrag(scene);
  const { currentHandle } = spotDrag;
  const dragHandlers = () => currentHandle() ? spotDrag.pointerHandlers : pointerHandlers;
  const markerIds = React.useRef(new WeakMap<Light | SceneNode, number>());
  const nextMarkerId = React.useRef(0);
  const selectedNode = scene.selectedNode?.renderNode;
  const defaultCamera = scene.defaultCameraNode;

  function markerId(owner: Light | SceneNode) {
    let id = markerIds.current.get(owner);
    if (id === undefined) {
      id = nextMarkerId.current++;
      markerIds.current.set(owner, id);
    }
    return id;
  }

  React.useLayoutEffect(() => {
    submitted.current = undefined;
    lastMarkers.current = [];
    setMarkers(lastMarkers.current);
    currentGuide.current = undefined;
    setSpotGuide(undefined);
    scratch.lights.clear();
  }, [root, scratch]);

  React.useLayoutEffect(() => renderer.addFrameListener(frame => {
    if (scene.root !== root) return;
    submitted.current = frame;
    const { viewProjection } = frame;
    const next: Marker[] = [];
    const { lights, clip, point } = scratch;
    lights.clear();
    const previous = lastMarkers.current;
    const selectedNode = scene.selectedNode?.renderNode;
    let nextGuide: SpotGuide | undefined;
    for (const light of renderer.scene.getLights()) {
      if (selectedNode && light.renderNode === selectedNode && light.props.lightType === 'spot') {
        const guide = projectSpotLightGuide(light, viewProjection, currentHandle(light));
        if (guide) nextGuide = { ...guide, light };
      }

      const position = projectPoint(vec4.transformMat4(light.worldPosition, viewProjection));
      if (position) {
        const marker = { light, id: markerId(light), ...position, offset: 0 };
        next.push(marker);
        if (scene.cameraPlacements.size) lights.set(light.renderNode, marker);
      }
    }

    for (const camera of scene.cameraPlacements) {
      const light = lights.get(camera.renderNode);
      const position = light ?? projectPoint(vec4.transformMat4(cameraPosition(camera, clip), viewProjection, clip),
        1, point);
      if (!position) continue;
      // Separate co-located buttons in CSS pixels, keeping the drag anchor at the object origin.
      if (light) light.offset = -15;
      const inactive = !camera.renderNode.active;
      const offset = light ? 15 : 0;
      const { x, y } = position;
      const last = previous[next.length];
      if (last?.camera === camera && last.x === x && last.y === y && last.offset === offset
          && last.inactive === inactive) {
        next.push(last);
      } else {
        next.push({ camera, id: markerId(camera), x, y, inactive, offset });
      }
    }

    if (previous.length !== next.length || next.some((marker, index) => {
      const last = previous[index];
      return marker.camera ? marker !== last
        : marker.light !== last.light || marker.x !== last.x || marker.y !== last.y || marker.offset !== last.offset;
    })) {
      lastMarkers.current = next;
      setMarkers(next);
    }
    currentGuide.current = nextGuide;
    setSpotGuide((previous) => previous && nextGuide && previous.light === nextGuide.light
      && previous.outer === nextGuide.outer && previous.inner === nextGuide.inner && previous.axis === nextGuide.axis
      && previous.handles.length === nextGuide.handles.length
      && previous.handles.every((handle, index) => {
        const nextHandle = nextGuide.handles[index];
        return handle.kind === nextHandle.kind && handle.x === nextHandle.x && handle.y === nextHandle.y;
      }) ? previous : nextGuide);
  }), [renderer, scene, root, currentHandle, scratch]);

  const activateMarker = React.useCallback((marker: Marker, event?: React.PointerEvent) => {
    if (!submitted.current?.valid) return;
    if (event && (event.button !== 0 || isDragging() || currentHandle())) return;
    const node = findNode(scene, marker);
    if (!node) return;
    scene.setSelected(node);
    if (!event || !overlay.current) return;
    const anchor = marker.camera ? cameraPosition(marker.camera) : marker.light.worldPosition;
    startDrag(event, overlay.current, node, submitted.current.viewProjection, anchor, marker.camera ? 3 : 0);
  }, [scene, isDragging, currentHandle, startDrag]);

  return (
    <div
      className={styles.sceneOverlay}
      ref={overlay}
      onPointerMove={(event) => dragHandlers().onPointerMove(event)}
      onPointerUp={(event) => dragHandlers().onPointerUp(event)}
      onPointerCancel={(event) => dragHandlers().onPointerCancel(event)}
      onLostPointerCapture={(event) => dragHandlers().onLostPointerCapture(event)}
      onWheel={(event) => { if (isDragging() || currentHandle()) event.stopPropagation(); }}
    >
      {scene.selectedNode?.sceneObject.components.ReflectionProbe && (
        <ProbeBounds renderer={renderer} node={scene.selectedNode} />
      )}
      {scene.selectedNode?.sceneObject.components.Camera && (
        <CameraFrustum renderer={renderer} node={scene.selectedNode} />
      )}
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
        const origin = markers.find(marker => marker.light === spotGuide.light);
        const crowded = spotGuide.handles.some((other) => other !== handle && nearby(other))
          || (origin && nearby(origin));
        const spacing = origin?.offset ? 37 : 17;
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
              marginLeft: crowded ? (handle.kind === 'inner' ? -spacing : handle.kind === 'outer' ? spacing : 0) : 0,
              marginTop: crowded && handle.kind === 'aim' ? -17 : 0,
            }}
            onPointerDown={(event) => {
              const latest = currentGuide.current;
              const active = latest?.handles.find(({kind}) => kind === handle.kind);
              const node = scene.selectedNode;
              if (latest && active && node?.renderNode === latest.light.renderNode && overlay.current
                  && submitted.current?.valid && !isDragging()) {
                spotDrag.startDrag(event, overlay.current, node, latest.light, active,
                  submitted.current.viewProjection);
              }
            }}
          />
        );
      })}
      {markers.map(marker => (
        <MarkerButton key={marker.id} marker={marker} activate={activateMarker}
          isDefault={!!marker.camera && marker.camera === defaultCamera}
          selected={marker.camera ? scene.selectedNode === marker.camera
            : !!selectedNode && marker.light.renderNode === selectedNode} />
      ))}
    </div>
  );
});

export default SceneOverlay;
