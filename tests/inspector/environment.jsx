/* global document, window, MouseEvent, DragEvent, DataTransfer, Event, File, Response, KeyboardEvent */
/* global WheelEvent, PointerEvent */
import { createRoot } from 'react-dom/client';
import { runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import Project from '../../src/Project/Types/Project';
import ProjectPanel from '../../src/Project/Project';
import Inspector from '../../src/Inspector/Inspector';
import { gpu } from '../../src/Renderer/Gpu';
import { environmentCubes } from '../../src/Environment/EnvironmentCube';
import { store } from '../../src/State/store';
import { check, settle, type } from './input.mjs';

const Panels = observer(({ project }) => <>
  <ProjectPanel project={project} />
  <Inspector selectedItem={project.selectedItem} />
</>);

async function until(condition, message) {
  for (let i = 0; i < 100; i++) {
    await settle();
    if (condition()) return;
  }
  throw new Error(message + ' ' + document.body.innerText.slice(-400));
}

window.verifyEnvironment = async (projectId, data) => {
  const container = document.body.appendChild(document.createElement('div'));
  container.style.width = '384px';
  const root = createRoot(container);
  check(await gpu.ready(), 'WebGPU unavailable');
  const device = gpu.device;
  device.pushErrorScope('validation');
  const submit = device.queue.submit;
  const capture = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  capture.canvas.width = 64;
  capture.canvas.height = 32;
  let frames = 0;
  device.queue.submit = function(...args) {
    submit.apply(this, args);
    const canvas = document.querySelector('canvas[aria-label="Environment preview"]');
    if (canvas) {
      capture.drawImage(canvas, 0, 0, 64, 32);
      frames++;
    }
  };
  const original = window.fetch;
  let rejectMetadata = false;
  let uploads = 0;
  let reads = 0;
  let files = 0;
  let rejectSource = false;
  let holdSource = false;
  let pendingSource;
  let writes = 0;
  window.fetch = (url, init) => {
    if (init?.method && init.method !== 'GET') writes++;
    if (url.startsWith('/api/environments?')) uploads++;
    if (/^\/api\/environments\/\d+\/file/.test(url)) {
      files++;
      if (holdSource) {
        pendingSource = init.signal;
        return new Promise((_, reject) => {
          pendingSource.addEventListener('abort', () => reject(pendingSource.reason), { once: true });
        });
      }
      if (rejectSource) return Promise.resolve(new Response('{"message":"Source unavailable"}',
        { status: 404, headers: { 'Content-Type': 'application/json' } }));
    }
    if (/^\/api\/environments\/\d+$/.test(url)) {
      reads++;
      if (rejectMetadata) return Promise.resolve(new Response('{"message":"Metadata unavailable"}',
        { status: 404, headers: { 'Content-Type': 'application/json' } }));
    }
    return original(url, init);
  };
  // The browser harness omits the editor singleton and viewport startup.
  store.selectItem = async item => {
    runInAction(() => { store.project.selectedItem = item; });
    await item.getItem();
  };
  async function open() {
    const project = store.project = new Project();
    await project.open(projectId);
    root.render(<Panels key={reads} project={project} />);
    await settle();
    return project;
  }
  const find = selector => document.querySelector(selector);
  const row = name => [...container.querySelectorAll('[draggable=true]')].find(el => el.textContent === name);
  const menu = text => [...document.querySelectorAll('div')].find(el => el.textContent === text && !el.children.length);
  const inspector = () => find('section[aria-label="Environment"]');
  const selectFile = bytes => {
    const input = find('input[accept=".hdr"]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], 'Window.HDR'));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  try {
    const project = await open();
    find('[aria-label="Add project item"]').click();
    await settle();
    check(menu('Import environment...'), 'Missing environment import');
    const input = find('input[accept=".hdr"]');
    let chosen = false;
    input.onclick = event => { event.preventDefault(); chosen = true; };
    menu('Import environment...').click();
    check(chosen, 'Wrong file input');
    selectFile(data.slice(0, -1));
    await until(() => find('[aria-label="Import failed"]'), 'Missing validation error');
    check(!uploads && document.body.textContent.includes('Truncated'), 'Invalid HDR uploaded');
    find('[aria-label="Import failed"] button').click();
    await until(() => !find('[aria-label="Import failed"]'), 'Error dialog did not close');
    selectFile(data);
    await until(() => inspector()?.querySelector('dl'), 'Missing environment metadata');
    const item = project.selectedItem;
    check(item.type === 'environment' && uploads === 1 && reads === 1, 'Unexpected import requests');
    check(row('Window.HDR')?.querySelector('svg[aria-label="Environment"]'), 'Missing environment icon');
    check([...inspector().querySelectorAll('dd')].map(el => el.textContent).join('|') ===
      'Radiance HDR (RGBE)|16 × 8|Equirectangular|Linear sRGB|1|1', 'Incorrect Inspector metadata');
    check(!inspector().querySelector('dl input'), 'Unexpected editable metadata');
    const canvas = () => find('canvas[aria-label="Environment preview"]');
    const pixels = () => capture.getImageData(0, 0, 64, 32).data.join();
    const action = async (change, message) => {
      const before = frames;
      change();
      await until(() => frames > before, message);
    };
    await until(() => frames > 0, 'Preview failed');
    await settle();
    const idle = frames;
    const previewWrites = writes;
    const baseline = pixels();
    const [r, g, b] = capture.getImageData(32, 16, 1, 1).data;
    check(g > r + 40 && b > r + 40 && g < 240, 'Expected tone-mapped cyan at -Z ' + [r, g, b]);
    await settle();
    check(frames === idle && files === 1, 'Idle preview work');
    const exposure = () => find('[aria-label="Preview exposure"]');
    const reset = () => find('[aria-label="Reset view and exposure"]').click();
    await action(() => type(exposure(), '-3'), 'No exposure update');
    check(capture.getImageData(32, 16, 1, 1).data[1] < g - 40, 'Exposure did not darken preview');
    await action(reset, 'No reset');
    check(pixels() === baseline && exposure().value === '0', 'Reset failed');
    const wheel = () => {
      const event = new WheelEvent('wheel', { deltaX: 100, deltaY: 30, bubbles: true, cancelable: true });
      canvas().dispatchEvent(event);
      check(event.defaultPrevented, 'Preview wheel escaped');
    };
    await action(wheel, 'No panorama rotation');
    check(pixels() !== baseline, 'Panorama did not rotate');
    await action(reset, 'No panorama reset');
    const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label);
    await action(() => button('Perspective').click(), 'No perspective view');
    await settle();
    const perspective = pixels();
    check(perspective !== baseline, 'Projection did not change');
    await action(wheel, 'No perspective rotation');
    check(pixels() !== perspective, 'Perspective did not rotate');
    await action(reset, 'No perspective reset');
    check(pixels() === perspective, 'Perspective reset changed mode');
    await action(() => {
      const target = canvas();
      // Synthetic pointer events do not create a native pointer for capture.
      target.setPointerCapture = () => {};
      for (const [name, x] of [['pointerdown', 0], ['pointermove', 140], ['lostpointercapture', 140]]) {
        target.dispatchEvent(new PointerEvent(name, { bubbles: true, isPrimary: true, pointerId: 1, clientX: x }));
      }
    }, 'No pointer navigation');
    check(pixels() !== perspective, 'Pointer drag did not rotate');
    await action(() => type(exposure(), '1.5'), 'No exposure before expansion');
    const small = canvas().width;
    await action(() => find('[aria-label="Expand preview"]').click(), 'No expanded view');
    check(find('dialog[open]') && canvas().width > small && exposure().value === '1.5', 'Expansion lost state');
    await action(() => find('[aria-label="Close expanded preview"]').click(), 'No inline view');
    check(!find('dialog') && files === 1 && writes === previewWrites, 'Preview refetched or persisted changes');
    button('Preview').click();
    await until(() => !canvas() && !environmentCubes.usage.allocatedBytes, 'Hidden preview retained resources');
    rejectSource = true;
    button('Preview').click();
    await until(() => inspector().textContent.includes('Source unavailable'), 'Missing preview error');
    rejectSource = false;
    await action(() => button('Retry').click(), 'No preview after retry');
    check(files === 3, 'Unexpected retry requests');

    const enter = el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    enter(row('Window.HDR'));
    await settle();
    const rename = find('input[aria-label="Project item name"]');
    type(rename, 'Daylight');
    enter(rename);
    await until(() => inspector()?.querySelector('strong')?.textContent === 'Daylight', 'Rename failed');
    const dataTransfer = new DataTransfer();
    const drag = (el, name) => el.dispatchEvent(new DragEvent(name, { dataTransfer, bubbles: true, cancelable: true }));
    drag(row('Daylight'), 'dragstart');
    drag(row('Lighting'), 'dragover');
    await settle();
    drag(row('Lighting'), 'drop');
    drag(row('Daylight'), 'dragend');
    await until(() => item.parent?.name === 'Lighting', 'Move failed');
    const folder = item.parent;
    const longFolder = 'Lighting and reflections for the evening scene';
    const longAsset = 'DaylightThroughTheWestFacingWindow.hdr';
    runInAction(() => {
      folder.name = longFolder;
      item.name = longAsset;
    });
    container.style.width = '180px';
    await settle();
    for (const name of [longFolder, longAsset]) {
      const entry = row(name);
      const label = entry.querySelector('span');
      const css = window.getComputedStyle(label);
      check(css.whiteSpace === 'nowrap' && css.textOverflow === 'ellipsis' && css.overflow === 'hidden'
        && label.scrollWidth > label.clientWidth && entry.scrollWidth === entry.clientWidth, 'Expected elided name');
      entry.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      check(entry.title === name, 'Missing full project name');
      entry.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    }
    container.style.width = '640px';
    for (const name of [longFolder, longAsset]) {
      const entry = row(name);
      entry.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      check(!entry.title, 'Unnecessary tooltip after widening project panel');
    }
    container.style.width = '384px';
    runInAction(() => {
      folder.name = 'Lighting';
      item.name = 'Daylight';
    });
    const reopened = await open();
    await until(() => row('Daylight'), 'Missing environment after reopen');
    check(!inspector() && reads === 1, 'Metadata eagerly loaded');
    rejectMetadata = true;
    row('Daylight').click();
    await until(() => inspector()?.textContent.includes('Metadata unavailable'), 'Missing server error');
    rejectMetadata = false;
    holdSource = true;
    inspector().querySelector('button').click();
    await until(() => inspector()?.querySelector('dl'), 'Retry failed');
    await until(() => pendingSource && files === 4, 'Missing pending source');
    row('Lighting').click();
    await until(() => pendingSource.aborted && !inspector(), 'Selection change did not cancel pending preview');
    holdSource = false;
    row('Daylight').click();
    await until(() => canvas() && files === 5, 'Preview missing after reopening project');
    check(reopened.selectedItem.item.id === item.itemId && reads === 3, 'Wrong asset or metadata load');
    row('Daylight').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    await settle();
    menu('Delete').click();
    await until(() => !row('Daylight') && !inspector(), 'Delete failed');
    await until(() => !environmentCubes.usage.allocatedBytes, 'Deleted preview retained resources');
    const error = await device.popErrorScope();
    check(!error, error?.message);
    return item.itemId;
  } finally {
    device.queue.submit = submit;
    window.fetch = original;
    root.unmount();
    container.remove();
  }
};
