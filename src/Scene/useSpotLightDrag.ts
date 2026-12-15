import React from 'react';
import { mat4, quat, vec3, vec4, type Mat4, type Vec4 } from 'wgpu-matrix';
import type Light from '../Renderer/Drawables/Light';
import { getEulerAngles, radToDeg } from '../Renderer/Math';
import { SPOT_LIGHT_DEFAULTS, SPOT_MAX_ANGLE, SPOT_MIN_OUTER_ANGLE } from '../Renderer/Properties/LightProps';
import { ComponentType, type TransformPropsInterface } from '../Renderer/Types';
import type { SpotHandle } from './spotLightGuide';
import type SceneNode from './Types/SceneNode';
import type { SceneInterface } from './Types/Types';

type DragAction = {
  move: (point: Vec4 | undefined) => void;
  finish: (cancelled: boolean) => void;
};

type Drag = {
  pointerId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  handle: SpotHandle;
  light: Light;
  clipToWorld: Mat4;
  action: DragAction;
  moved: boolean;
};

function aimAction(scene: SceneInterface, node: SceneNode, origin: Vec4, direction: Vec4): DragAction | undefined {
  const transform = node.sceneObject.components[ComponentType.Transform] as TransformPropsInterface | undefined;
  const parent = node.renderNode.parentNode;
  const worldToParent = parent ? mat4.inverse(parent.transform) : mat4.identity();
  if (!transform || !worldToParent.every(Number.isFinite)) return;

  const [x, y, z] = transform.rotate.get();
  const start: [number, number, number] = [x, y, z];
  const rotation = quat.fromEuler(x, y, z, 'xyz');
  const localDirection = vec3.normalize(vec4.transformMat4(direction, worldToParent));

  return {
    move(point) {
      if (!point) {
        scene.setTransformRotation(node, start);
        return;
      }

      const offset = vec4.subtract(point, origin);
      const aim = vec3.normalize(vec4.transformMat4(offset, worldToParent));
      if (!vec3.lengthSq(aim)) return;

      // Rotate the original local orientation by the shortest arc, preserving its roll.
      const delta = quat.rotationTo(localDirection, aim);
      const [rx, ry, rz] = getEulerAngles(quat.multiply(delta, rotation));
      scene.setTransformRotation(node, [rx, ry, rz]);
    },
    finish(cancelled) {
      scene.finishTransformRotation(node, cancelled ? start : undefined);
    },
  };
}

function angleAction(
  scene: SceneInterface, node: SceneNode, light: Light, handle: SpotHandle, origin: Vec4, direction: Vec4,
): DragAction | undefined {
  const { radial } = handle;
  if (!radial) return;
  const props = light.props;
  const property = handle.kind === 'inner' ? 'spotInnerAngle' : 'spotOuterAngle';
  const innerAngle = Math.min(props.spotInnerAngle, props.spotOuterAngle);
  const min = property === 'spotInnerAngle' ? 0 : Math.max(SPOT_MIN_OUTER_ANGLE, innerAngle);
  const max = property === 'spotInnerAngle' ? props.spotOuterAngle : SPOT_MAX_ANGLE;
  const start = props[property];
  const base = node.sceneObject.isTopLevel && !node.modifierNode;
  const field = {
    get: () => props[property],
    replace: (value: number) => { props[property] = value; },
  };

  function setAngle(value: number) {
    if (base) {
      scene.setComponentProperty(node, {
        componentType: ComponentType.Light, path: [property], grouping: 'gesture',
        defaultValue: SPOT_LIGHT_DEFAULTS[property], field,
      }, value);
    } else {
      node.sceneObject.updateComponent(ComponentType.Light, { [property]: value }, true);
    }
  }

  return {
    move(point) {
      if (!point) {
        setAngle(start);
        return;
      }

      const offset = vec3.subtract(point, origin);
      const angle = 2 * radToDeg(Math.atan2(vec3.dot(offset, radial), vec3.dot(offset, direction)));
      setAngle(Math.min(max, Math.max(min, Math.round(angle * 10) / 10)));
    },
    finish(cancelled) {
      if (cancelled) setAngle(start);
      if (base) {
        scene.finishPropertyEdits();
      } else if (!cancelled && props[property] !== start) {
        void scene.saveOverride(node, ComponentType.Light, { [property]: props[property] }, true);
      }
    },
  };
}

export default function useSpotLightDrag(scene: SceneInterface) {
  const drag = React.useRef<Drag>();

  React.useEffect(() => () => {
    const current = drag.current;
    drag.current = undefined;
    if (current?.moved) current.action.finish(true);
  }, [scene]);

  function startDrag(
    event: React.PointerEvent, overlay: HTMLDivElement, node: SceneNode, light: Light,
    handle: SpotHandle, viewProjection: Mat4,
  ) {
    const canEdit = (node.sceneObject.isTopLevel && !node.modifierNode) || node.getTopLevelModifierNode()?.modifierNode;
    if (event.button !== 0 || drag.current || scene.sceneHistoryPending || node.positionPreview || !canEdit) return;
    const { width, height } = overlay.getBoundingClientRect();
    const clipToWorld = mat4.inverse(viewProjection);
    if (!width || !height || !clipToWorld.every(Number.isFinite)) return;

    const origin = light.worldPosition;
    const direction = vec4.normalize(vec4.negate(light.directionToLight));
    if (!vec4.lengthSq(direction)) return;
    const action = handle.kind === 'aim'
      ? aimAction(scene, node, origin, direction)
      : angleAction(scene, node, light, handle, origin, direction);
    if (!action) return;

    scene.finishPropertyEdits();
    drag.current = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY, width, height,
      clipToWorld, handle, light, action, moved: false,
    };
    overlay.setPointerCapture(event.pointerId);
    event.stopPropagation();
  }

  function moveDrag(event: React.PointerEvent) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.moved && Math.hypot(dx, dy) < 2) return;
    current.moved = true;
    if (!dx && !dy) {
      current.action.move(undefined);
      return;
    }

    // Keep the handle at its starting view depth while moving it across the screen.
    const [x, y, z, w] = current.handle.clip;
    const point = vec4.transformMat4(
      [x + 2 * dx * w / current.width, y - 2 * dy * w / current.height, z, w], current.clipToWorld,
    );
    if (point[3] && point.every(Number.isFinite)) current.action.move(vec4.divScalar(point, point[3], vec4.create()));
  }

  function finishDrag(event: React.PointerEvent, cancelled: boolean) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!cancelled) moveDrag(event);
    drag.current = undefined;
    if (current.moved) current.action.finish(cancelled);
    event.stopPropagation();
  }

  const currentHandle = React.useCallback((light?: Light) => {
    const current = drag.current;
    return current && (!light || current.light === light) ? current.handle : undefined;
  }, []);

  return {
    startDrag,
    currentHandle,
    pointerHandlers: {
      onPointerMove: moveDrag,
      onPointerUp: (event: React.PointerEvent) => finishDrag(event, false),
      onPointerCancel: (event: React.PointerEvent) => finishDrag(event, true),
      onLostPointerCapture: (event: React.PointerEvent) => finishDrag(event, true),
    },
  };
}
