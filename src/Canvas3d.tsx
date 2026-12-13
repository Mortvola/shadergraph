import React from 'react';
import { gpu } from './Renderer/Gpu';
import type Renderer from './Renderer/Renderer';

type PropsType = {
  renderer: Renderer,
  children?: React.ReactNode,
  pointerHandlers?: Pick<React.DOMAttributes<HTMLCanvasElement>,
    'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture'>,
  onWheel?: (event: React.WheelEvent<HTMLDivElement>) => void,
}

const Canvas3d: React.FC<PropsType> = ({
  renderer,
  children,
  pointerHandlers,
  onWheel,
}) => {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);

  React.useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const maxSize = gpu.device.limits.maxTextureDimension2D;
    const resize = (width: number, height: number) => {
      const nextWidth = Math.max(1, Math.min(Math.round(width), maxSize));
      const nextHeight = Math.max(1, Math.min(Math.round(height), maxSize));
      if (canvas.width !== nextWidth) {
        canvas.width = nextWidth;
      }
      if (canvas.height !== nextHeight) {
        canvas.height = nextHeight;
      }
    };

    const initialRect = canvas.getBoundingClientRect();
    resize(initialRect.width * devicePixelRatio, initialRect.height * devicePixelRatio);
    renderer.setCanvas(canvas);
    renderer.start();

    const observer = new ResizeObserver(([entry]) => {
      const pixels = entry.devicePixelContentBoxSize?.[0];
      resize(
        pixels?.inlineSize ?? entry.contentRect.width * devicePixelRatio,
        pixels?.blockSize ?? entry.contentRect.height * devicePixelRatio,
      );
    });
    try {
      observer.observe(canvas, { box: 'device-pixel-content-box' });
    }
    catch {
      observer.observe(canvas);
    }

    return () => {
      observer.disconnect();
      renderer.clearCanvas(canvas);
    };
  }, [renderer]);

  return (
    <div className="canvas-wrapper" onWheel={onWheel}>
      <canvas ref={canvasRef} {...pointerHandlers} />
      {children}
    </div>
  )
}

export default Canvas3d;
