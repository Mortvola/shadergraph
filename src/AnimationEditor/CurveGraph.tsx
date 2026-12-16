import React from 'react';
import { controlValues, type Curve, type KeySet, type Side } from '../Animation/Clip';
import s from './AnimationDock.module.scss';

export const colors = ['#be4140', '#208146', '#2769cc', '#9848b5'];
export type Bounds = { low: number, high: number };

export function frameValues(tracks: Curve[]): Bounds {
  let low = Infinity, high = -Infinity;
  for (const curve of tracks) {
    curve.forEach((key, i) => {
      const values = key.interpolation === 'cubic' && curve[i + 1] ? controlValues(curve, i) : [];
      low = Math.min(low, key.value, ...values);
      high = Math.max(high, key.value, ...values);
    });
  }
  if (low === Infinity) return { low: 0, high: 1 };
  return low === high ? { low: low - 0.5, high: high + 0.5 } : { low, high };
}

type Props = {
  focus?: number, labels: readonly string[], tracks: Curve[], duration: number, selection: KeySet, height: number,
  x: (time: number) => number, y: (value: number) => number,
};

export default function CurveGraph({ focus, labels, tracks, duration, selection, height, x, y }: Props) {
  const handles: React.ReactNode[] = [];
  const paths = tracks.map((curve, axis) => {
    if (!curve.length) return null;
    const point = (time: number, value: number) => x(time) + ',' + y(value);
    let path = 'M' + point(0, curve[0].value);
    function handle(i: number, side: Side, time: number, value: number) {
      const key = curve[i];
      if (!selection.has(key.id)) return;
      handles.push(<g key={key.id + side} stroke={colors[axis]}>
        <line x1={x(key.time)} y1={y(key.value)} x2={x(time)} y2={y(value)} />
        <circle className={s.handle} data-handle={side} data-id={key.id} cx={x(time)} cy={y(value)} r={5}
          fill="white" strokeWidth={2}><title>{labels[axis]} {side} tangent</title></circle>
      </g>);
    }
    curve.forEach((key, i) => {
      const prev = curve[i - 1];
      if (prev?.interpolation === 'cubic') {
        const third = (key.time - prev.time) / 3;
        const [a, b] = controlValues(curve, i - 1);
        path += ' C' + point(prev.time + third, a) + ' ' + point(key.time - third, b) + ' ';
        handle(i - 1, 'outgoing', prev.time + third, a);
        handle(i, 'incoming', key.time - third, b);
      } else {
        if (prev?.interpolation === 'step') path += ' H' + x(key.time);
        path += ' L';
      }
      path += point(key.time, key.value);
    });
    path += ' H' + x(duration);
    return <g key={axis} fill="none">
      <path d={path} stroke={colors[axis]} strokeWidth={focus === axis ? 3 : 2}
        opacity={focus === undefined || focus === axis ? 1 : 0.4} />
      <path data-curve={axis} d={path} stroke="transparent" strokeWidth={10} pointerEvents="stroke" cursor="pointer">
        <title>{labels[axis]} curve</title>
      </path>
    </g>;
  });
  if (focus !== undefined) paths.push(...paths.splice(focus, 1));
  return <svg width={x(duration) + 18} height={height}>{paths}{handles}</svg>;
}
