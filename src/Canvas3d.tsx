import React from 'react';
import { gpu } from './Renderer/Gpu';
import type Renderer from './Renderer/Renderer';
import { aspectRatio, fitViewport } from './Renderer/Viewport';

type PropsType = {
  renderer: Renderer,
  renderScale?: number,
  outputAspect?: number,
  className?: string,
  children?: React.ReactNode,
  pointerHandlers?: Pick<React.DOMAttributes<HTMLCanvasElement>,
    'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture'>,
  onCanvasWheel?: (event: WheelEvent) => void,
  onWheel?: (event: React.WheelEvent<HTMLDivElement>) => void,
}

const Canvas3d: React.FC<PropsType> = ({
  renderer,
  renderScale = 1,
  outputAspect,
  className,
  children,
  pointerHandlers,
  onWheel,
  onCanvasWheel,
}) => {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const options = React.useRef({ renderScale, outputAspect });
  const resize = React.useRef<() => void>();

  // React delegates wheel events passively. A pinch over the image must not zoom the browser.
  React.useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !onCanvasWheel) return;
    canvas.addEventListener('wheel', onCanvasWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onCanvasWheel);
  }, [onCanvasWheel]);

  React.useLayoutEffect(() => {
    options.current = { renderScale, outputAspect };
    resize.current?.();
  }, [renderScale, outputAspect]);

  React.useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const container = canvas?.parentElement;
    if (!canvas || !container) return;

    // Observe the available area, never the fitted canvas itself.
    function measure(bounds: DOMRect, pixels?: ResizeObserverSize) {
      return {
        width: bounds.width, height: bounds.height,
        pixelWidth: pixels?.inlineSize ?? bounds.width * devicePixelRatio,
        pixelHeight: pixels?.blockSize ?? bounds.height * devicePixelRatio,
      };
    }
    let size = measure(container.getBoundingClientRect());
    const apply = () => {
      const { renderScale, outputAspect } = options.current;
      const ratio = renderer.viewMode === 'scene' ? undefined : outputAspect;
      const frame = fitViewport(size, renderScale, gpu.device.limits.maxTextureDimension2D, ratio);
      // The camera canvas and local photo overlay share one fitted CSS rectangle.
      container.style.setProperty('--frame-width', ratio ? `${frame.width}px` : '100%');
      container.style.setProperty('--frame-height', ratio ? `${frame.height}px` : '100%');
      container.style.setProperty('--frame-left', `${frame.left}px`);
      container.style.setProperty('--frame-top', `${frame.top}px`);
      if (canvas.width !== frame.renderWidth) canvas.width = frame.renderWidth;
      if (canvas.height !== frame.renderHeight) canvas.height = frame.renderHeight;
      const aspect = outputAspect ?? aspectRatio(size.width, size.height);
      renderer.setViewportPixelSize(size.pixelWidth, size.pixelHeight, aspect);
    };
    resize.current = apply;
    renderer.setCanvas(canvas, apply);
    renderer.start();

    const observer = new ResizeObserver(([entry]) => {
      size = measure(entry.contentRect, entry.devicePixelContentBoxSize?.[0]);
      apply();
    });
    try {
      observer.observe(container, { box: 'device-pixel-content-box' });
    } catch {
      observer.observe(container);
    }

    // A display change can leave the CSS content box unchanged.
    let density = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    const onDensity = () => {
      density.removeEventListener('change', onDensity);
      density = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      density.addEventListener('change', onDensity);
      size = measure(container.getBoundingClientRect());
      apply();
    };
    density.addEventListener('change', onDensity);
    return () => {
      density.removeEventListener('change', onDensity);
      observer.disconnect();
      resize.current = undefined;
      renderer.clearCanvas(canvas);
    };
  }, [renderer]);

  return (
    <div className={className ? 'canvas-wrapper ' + className : 'canvas-wrapper'} onWheel={onWheel}
      style={{ backgroundColor: outputAspect ? 'black' : undefined }}>
      <canvas ref={canvasRef} style={{
        position: 'absolute', width: 'var(--frame-width)', height: 'var(--frame-height)',
        left: 'var(--frame-left)', top: 'var(--frame-top)',
      }} {...pointerHandlers} />
      {children}
    </div>
  )
}

export default Canvas3d;
