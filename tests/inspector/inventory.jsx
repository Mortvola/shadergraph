/* global window, document, performance, Response */
import { createRoot } from 'react-dom/client';
import AssetDependencies from '../../src/Project/AssetDependencies';
import Http from '../../src/Http/src';
import { check, settle, type } from './input.mjs';

window.checkInventory = async projectId => {
  const ui = createRoot(document.body.appendChild(document.createElement('div')));
  const requests = [];
  const original = window.fetch;
  window.fetch = async (url, options) => {
    requests.push([url, options?.method]);
    return original(url, options);
  };
  const wait = async predicate => {
    const start = performance.now();
    while (!predicate()) {
      check(performance.now() - start < 4000, document.body.innerText.slice(0, 400));
      await settle();
    }
  };
  const content = () => document.querySelector('section')?.textContent ?? '';
  const button = name => [...document.querySelectorAll('button')].find(b => b.textContent.startsWith(name));
  const show = open => ui.render(<AssetDependencies projectId={projectId} show={open} onClose={() => show(false)} />);
  try {
    show(false);
    await settle();
    check(!requests.length, 'Scanned while hidden');
    show(true);
    await wait(() => button('English walnut'));
    type(document.querySelector('input[type=search]'), 'Timber');
    await wait(() => content().includes('Surface'));
    check(content().includes('/English walnut') && content().includes('/Timber'), 'Missing aliases');
    document.querySelector('section summary').click();
    await wait(() => content().includes('Finish 100'));
    button('Lit • Interior surfaces').click();
    await wait(() => content().includes('shaderId'));
    button('Finish 99').click();
    await wait(() => content().includes('Protected use outside'));
    check(content().includes('No known path'), 'External use misreported as scene reachability');
    button('Aanimation-clip:1').click();
    await wait(() => content().includes('Clip.clipId'));
    document.querySelector('section summary').click();
    await wait(() => content().includes('Cycle'));
    show(false);
    await settle();
    // Simulate another editor save without mutating the fixture.
    window.fetch = async () => new Response(null, { status: 204 });
    await Http.patch('/api/materials/1', {});
    window.fetch = async (url, options) => {
      requests.push([url, options?.method]);
      return original(url, options);
    };
    show(true);
    await wait(() => document.body.textContent.includes('Stale'));
    button('Refresh').click();
    await wait(() => requests.length === 2 && !button('Refresh').disabled);
    check(!document.body.textContent.includes('Stale'), 'Refresh left stale flag');
    check(requests.every(([url, method]) => method === 'GET' && url === '/api/projects/' + projectId + '/dependencies'),
      'Viewer made an unexpected request');
  } finally {
    ui.unmount();
    window.fetch = original;
  }
};
