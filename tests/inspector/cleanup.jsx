/* global window, document, performance */
import { createRoot } from 'react-dom/client';
import Project from '../../src/Project/Types/Project';
import UnusedAssets from '../../src/Project/UnusedAssets';
import { check, settle } from './input.mjs';

window.checkCleanup = async projectId => {
  const ui = createRoot(document.body.appendChild(document.createElement('div')));
  const button = name => [...document.querySelectorAll('button')].find(b => b.textContent.startsWith(name));
  const target = () => [...document.querySelectorAll('label')].find(l => l.textContent.includes('texture:24'));
  const wait = async predicate => {
    const start = performance.now();
    while (!predicate()) {
      check(performance.now() - start < 5000, document.body.innerText.slice(0, 500));
      await settle();
    }
  };
  const click = async name => {
    check(button(name) && !button(name).disabled, 'Unavailable ' + name);
    button(name).click();
    await settle();
  };
  const project = new Project();
  await project.open(projectId);
  project.selectedItem = project.getItemByItemId(24, 'texture');
  check(project.selectedItem, 'Fixture texture missing');
  const errors = new Map([['test','Unsaved work']]);
  let deleted;
  const show = () => ui.render(<UnusedAssets projectId={projectId}
    prepare={() => project.prepareCleanup({ saveErrors: errors })}
    onDeleted={keys => { deleted = keys; project.forgetDeletedAssets(keys); }} onClose={() => ui.render(null)} />);
  try {
    show();
    await wait(target);
    check(button('Review').disabled && !document.querySelector('input:checked'), 'Unexpected preselection');
    target().querySelector('input').click();
    await settle();
    await click('Review');
    check(document.body.textContent.includes('resolve save errors') && !button('Permanently delete'), 'Ignored save errors');
    errors.clear();
    await click('Review');
    check(document.querySelectorAll('label').length === 1 && target(), 'Confirmation changed selection');
    await click('Cancel');
    show();
    await wait(target);
    check(!deleted && button('Review').disabled, 'Cancel changed data or kept selection');
    target().querySelector('input').click();
    await settle();
    await click('Review');
    await click('Permanently delete');
    await wait(() => deleted && button('Review') && document.querySelector('input'));
    check(!project.getItemByItemId(24, 'texture') && !project.selectedItem, 'Project retained deleted entry');
    const reloaded = new Project();
    await reloaded.open(projectId);
    check(!reloaded.getItemByItemId(24, 'texture') && reloaded.getItemByItemId(7, 'texture'), 'Reload mismatch');
    check(deleted.join() === 'texture:24' && !target() && button('Review').disabled, 'Cleanup failed to refresh');
  } finally {
    ui.unmount();
  }
};
