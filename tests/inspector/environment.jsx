/* global document, window, MouseEvent, DragEvent, DataTransfer, Event, File, Response, KeyboardEvent */
import { createRoot } from 'react-dom/client';
import { runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import Project from '../../src/Project/Types/Project';
import ProjectPanel from '../../src/Project/Project';
import Inspector from '../../src/Inspector/Inspector';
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
  const root = createRoot(container);
  const original = window.fetch;
  let rejectMetadata = false;
  let uploads = 0;
  let reads = 0;
  let files = 0;
  window.fetch = (url, init) => {
    if (url.startsWith('/api/environments?')) uploads++;
    if (/^\/api\/environments\/\d+\/file/.test(url)) files++;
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
    check(!inspector().querySelector('input'), 'Unexpected editable fields');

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
    const reopened = await open();
    await until(() => row('Daylight'), 'Missing environment after reopen');
    check(!inspector() && reads === 1, 'Metadata eagerly loaded');
    rejectMetadata = true;
    row('Daylight').click();
    await until(() => inspector()?.textContent.includes('Metadata unavailable'), 'Missing server error');
    rejectMetadata = false;
    inspector().querySelector('button').click();
    await until(() => inspector()?.querySelector('dl'), 'Retry failed');
    check(reopened.selectedItem.item.id === item.itemId && reads === 3 && files === 0, 'Wrong asset or source load');
    row('Daylight').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    await settle();
    menu('Delete').click();
    await until(() => !row('Daylight') && !inspector(), 'Delete failed');
    return item.itemId;
  } finally {
    window.fetch = original;
    root.unmount();
    container.remove();
  }
};
