import assert from 'node:assert/strict';
import { argv } from 'node:process';
import { runExperiments } from './run-calibration-experiments.mjs';
import { trials } from './reflection-settings.mjs';

const name = argv[3];
assert(name === 'sweep' || Object.hasOwn(trials,name),'Specify a reflection trial');
const expression = name === 'sweep' ? 'window.sweep()' : 'window.reflection("'+name+'")';
await runExperiments('tests/performance/reflection.mjs',{ [name]: expression });
