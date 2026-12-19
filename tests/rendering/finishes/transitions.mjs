/* global GPUShaderStage */
import { check } from '../../inspector/input.mjs';
import { gpuSamples, summarize } from '../../performance/frame-times.mjs';

// Exercise the first quantization boundary and a slow fade through the full range.
// Measure screen-space changes after display conversion, not BRDF energy.
export async function fade(material, field, draw, baseline) {
  const defaults = material.fragBindings.defaults;
  const saved = defaults[field];
  const set = value => material.updateProperty(GPUShaderStage.FRAGMENT, field, value);
  try {
    set(0);
    const plain = await draw();
    set(0.001);
    const below = await draw();
    check(!plain.some((v, i) => v !== below[i]), 'Sub-threshold coverage changed pixels');
    let previous = plain;
    let largestStep = 0, firstStep = 0, firstStepPixelsOver4 = 0, changed = 0;
    const levels = [1, ...Array.from({ length: 32 }, (_, i) => Math.round((i + 1) * 255 / 32))];
    for (const byte of levels) {
      set(byte / 255);
      const current = await draw();
      let peak = 0;
      for (let i = 0; i < current.length; i += 4) {
        if (byte === 255 && (current[i] !== plain[i] || current[i+1] !== plain[i+1] ||
          current[i+2] !== plain[i+2])) changed++;
        const delta = Math.max(Math.abs(current[i] - previous[i]), Math.abs(current[i+1] - previous[i+1]),
          Math.abs(current[i+2] - previous[i+2]));
        if (byte === 1 && delta > 4) firstStepPixelsOver4++;
        peak = Math.max(peak, delta);
      }
      check(peak > 0, 'No visible response at ' + byte);
      if (byte === 1) firstStep = peak;
      largestStep = Math.max(largestStep, peak);
      previous = current;
    }
    check(changed > 100000, 'Insufficient coated area');
    return { steps: levels.length, changed, firstStep, firstStepPixelsOver4, largestStep };
  } finally {
    set(saved);
    const restored = await draw();
    check(!baseline.some((v, i) => v !== restored[i]), 'Fade did not restore ' + field);
  }
}

// Reverse the order of successive pairs to limit bias from warming or throttling.
// Only the selected finish changes. Do not read pixels during timestamp collection.
export async function compareFinish(renderer, material, field, frames, submit) {
  const saved = material.fragBindings.defaults[field];
  const set = value => material.updateProperty(GPUShaderStage.FRAGMENT, field, value);
  const enabled = i => i % 4 === 1 || i % 4 === 2;
  try {
    const samples = await gpuSamples(renderer, async i => {
      set(enabled(i) ? saved : 0);
      await submit();
    }, frames * 2);
    if (!samples) return null;
    const mode = active => summarize(samples.filter((_, i) => enabled(i) === active), true);
    return { zero: mode(false), authored: mode(true) };
  } finally {
    set(saved);
  }
}
