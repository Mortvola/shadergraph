/* global document, Event, devicePixelRatio */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { settle, type } from '../inspector/input.mjs';
import '../../src/App.scss';
import AspectRatio, { initialFraming } from '../../src/AspectRatio';
import Canvas3d from '../../src/Canvas3d';
import Renderer from '../../src/Renderer/Renderer';
import CameraProps from '../../src/Renderer/Properties/CameraProps';
import RenderNode from '../../src/Renderer/Drawables/SceneNodes/RenderNode';
import { CameraGuide } from '../../src/Scene/cameraGuide';
import { fitViewport, viewportPoint, aspectRatio } from '../../src/Renderer/Viewport';

function Fixture({ renderer, preview, scale }) {
  const [value, onChange] = React.useState(initialFraming);
  return <>
    <div style={{ width: 360, height: 240 }}>
      <Canvas3d renderer={renderer} outputAspect={value.aspect} renderScale={scale} />
    </div>
    <div style={{ width: 96, height: 48 }}>
      <Canvas3d renderer={preview} />
    </div>
    <AspectRatio value={value} onChange={onChange} />
  </>;
}

export async function verifyViewport(check) {
  const size = { width: 800, height: 600, pixelWidth: 1600, pixelHeight: 1200 };
  const wide = fitViewport(size, 1, 1024, 16 / 9);
  check(wide.top === 75 && wide.renderWidth === 1024 && wide.renderHeight === 576, 'Landscape GPU limit');
  const tall = fitViewport(size, 1, 1024, 9 / 16);
  check(tall.renderWidth === 576 && tall.renderHeight === 1024, 'Portrait GPU limit');
  check(fitViewport(size, 0.75, 4096).renderHeight === 900, 'Device pixels before scale');
  check(!aspectRatio(1, 0) && !aspectRatio(Infinity, 2) && !aspectRatio(-1, 3), 'Invalid ratios');
  check(!viewportPoint({ ...wide, width: 0 }, 0, 75), 'Hidden viewport');

  const renderer = await Renderer.create(false);
  const preview = await Renderer.create(false);
  renderer.start = preview.start = () => {};
  const shot = new CameraProps({ fieldOfView: 90 }).bind(new RenderNode());
  renderer.playback = { outputCameraRuntime: shot };
  const guide = new CameraGuide();
  let frame;
  const unsubscribe = renderer.addFrameListener(view => { frame = view; });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const render = scale => flushSync(() => root.render(<Fixture renderer={renderer} preview={preview} scale={scale} />));
  try {
    render(1);
    await settle();
    const [canvas, independent] = host.querySelectorAll('canvas');
    const rect = () => canvas.getBoundingClientRect();
    const select = host.querySelector('select');
    const choose = value => flushSync(() => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await renderer.drawScene(0);
    check(frame.valid && frame.outputAspect === 1.5 && select.value === 'Free', 'Free by default');
    const revision = frame.revision;
    guide.project(shot, frame);
    choose('9:16');
    check(!frame.valid && rect().width === 360, 'Scene stays full size and rejects stale picking');
    await renderer.drawScene(1);
    guide.project(shot, frame);
    check(frame.revision === revision && guide.view.aspect[0] === 9 / 16, 'Only the guide lens changed');
    renderer.viewMode = 'output';
    const portrait = rect();
    const bounds = canvas.parentElement.getBoundingClientRect();
    check(!frame.valid && portrait.width === 135 && portrait.left === bounds.left + 112.5, 'Pillarboxing');
    check(!viewportPoint(portrait, bounds.left, bounds.top), 'Side bar picked');
    const center = viewportPoint(portrait, bounds.left + 180, bounds.top + 120);
    check(center.x === 0 && center.y === 0, 'Image center');
    const first = viewportPoint(portrait, portrait.left, portrait.top);
    const last = viewportPoint(portrait, portrait.right, portrait.bottom);
    check(first.x === -1 && first.y === 1 && last.x === 1 && last.y === -1, 'Image corners');
    render(0.5);
    await renderer.drawScene(2);
    check(canvas.width === Math.round(67.5 * devicePixelRatio) && rect().width === 135
      && guide.view.lens.matrix.every((v, i) => renderer.sceneView.lens.matrix[i] === v), 'Scaled shot and guide');
    check(independent.width === Math.round(96 * devicePixelRatio) && independent.getBoundingClientRect().height === 48,
      'Preview inherited scene framing or scale');
    render(1);
    check(!frame.valid, 'Scale change invalidates picking');
    choose('16:9');
    check(rect().height === 202.5 && !viewportPoint(rect(), bounds.left + 180, bounds.top), 'Letterboxing');
    choose('Custom');
    const width = host.querySelector('input');
    flushSync(() => type(width, '9'));
    check(rect().width === 240, 'Custom square');
    flushSync(() => type(width, ''));
    check(rect().width === 240 && host.querySelector('[role=status]'), 'Incomplete ratio retains framing');
    await renderer.drawScene(3);
    host.firstElementChild.style.width = '180px';
    await settle();
    check(!frame.valid && rect().height === 180, 'Container resize');
    choose('Free');
    check(rect().height === 240 && rect().width === 180, 'Free fills resized viewport');
    host.firstElementChild.style.width = '181px';
    render(0.5);
    await settle();
    await renderer.drawScene(4);
    check(frame.outputAspect === 181 / 240, 'Free framing changed with backing pixel rounding');
  } finally {
    unsubscribe();
    root.unmount();
    host.remove();
  }
}
