import React from 'react';
import { Lightbulb } from 'lucide-react';
import { vec4 } from 'wgpu-matrix';
import type Renderer from '../Renderer/Renderer';
import styles from './Scene.module.scss';

type Marker = { x: number; y: number };

export default function LightBillboards({ renderer }: { renderer: Renderer }) {
  const [markers, setMarkers] = React.useState<Marker[]>([]);

  React.useEffect(() => renderer.addFrameListener((viewProjection) => {
    const next: Marker[] = [];
    for (const light of renderer.scene.lights) {
      const [x, y, z, w] = vec4.transformMat4(light.worldPosition, viewProjection);
      if (w > 0 && z >= 0 && z <= w && Math.abs(x) <= w && Math.abs(y) <= w) {
        next.push({ x: (1 + x / w) * 50, y: (1 - y / w) * 50 });
      }
    }

    setMarkers((previous) => previous.length === next.length
      && previous.every(({ x, y }, index) => x === next[index].x && y === next[index].y)
      ? previous
      : next);
  }), [renderer]);

  return (
    <div className={styles.lightBillboards} aria-hidden="true">
      {markers.map(({ x, y }, index) => (
        <span className={styles.lightBillboard} key={index} style={{ left: `${x}%`, top: `${y}%` }}>
          <Lightbulb size={16} />
        </span>
      ))}
    </div>
  );
}
