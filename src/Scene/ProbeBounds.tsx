import React from 'react';
import { observer } from 'mobx-react-lite';
import { vec4d } from 'wgpu-matrix';
import type Renderer from '../Renderer/Renderer';
import type { SubmittedView } from '../Renderer/RenderView';
import type ReflectionProbeProps from '../Renderer/Properties/ReflectionProbeProps';
import type SceneNode from './Types/SceneNode';
import { projectSegment } from './guideProjection';
import styles from './Scene.module.scss';

export function projectBox(frame: SubmittedView, world: ArrayLike<number>, extent: number[], inset: number) {
  const points = Array.from({ length: 8 }, (_, corner) => {
    const p = vec4d.create(0, 0, 0, 1);
    for (let axis = 0; axis < 3; axis++) {
      p[axis] = world[12 + axis] + (corner & (1 << axis) ? 1 : -1) * (extent[axis] - inset);
    }
    return vec4d.transformMat4(p, frame.viewProjection, p);
  });
  let path = '';
  for (let i = 0; i < 8; i++) {
    for (const bit of [1, 2, 4]) {
      if (!(i & bit)) path += projectSegment(points[i], points[i | bit]);
    }
  }
  return path;
}

export default observer(function ProbeBounds({ renderer, node }: { renderer: Renderer; node: SceneNode }) {
  const props = node.sceneObject.components.ReflectionProbe as ReflectionProbeProps;
  const x = props.sizeX.get() / 2;
  const y = props.sizeY.get() / 2;
  const z = props.sizeZ.get() / 2;
  const fade = Math.min(x, y, z, props.fadeDistance.get());
  const [paths, setPaths] = React.useState<string[]>([]);
  React.useLayoutEffect(() => {
    let view = -1, world = -1;
    const extent = [x, y, z];
    return renderer.addFrameListener(frame => {
      const placement = node.renderNode;
      if (view === frame.revision && world === placement.worldRevision) return;
      view = frame.revision;
      world = placement.worldRevision;
      setPaths([projectBox(frame, placement.transform, extent, 0),
        fade ? projectBox(frame, placement.transform, extent, fade) : '']);
    });
  }, [node, renderer, x, y, z, fade]);
  return <svg className={styles.probeBounds} data-inactive={!props.enabled.get() || !node.active}
    viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Reflection probe bounds">
    <path data-probe="bounds" d={paths[0]} />
    <path data-probe="fade" d={paths[1]} strokeDasharray="4 4" />
  </svg>;
});
