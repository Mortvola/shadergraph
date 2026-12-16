/* global document, requestAnimationFrame, HTMLInputElement, Event, KeyboardEvent */
function check(condition, message) {
  if (!condition) throw new Error(message);
}

const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
async function settle() {
  await frame();
  await frame();
}

// Bypass React's input value tracker to dispatch the browser's input sequence.
function type(input, ...values) {
  check(!input.disabled && !input.readOnly, 'Expected editable field');
  input.focus();
  for (const value of values) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

async function finish(input, key = 'Enter') {
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await settle();
  check(document.activeElement !== input, key + ' did not end editing');
}

export { check, settle, type, finish };
