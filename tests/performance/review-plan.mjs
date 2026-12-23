import { loads } from './arena-model.mjs';

export const revisions = {
  baseline: 'd1a8a0250e41e44c4692739e11a2fd501bd5ddf4',
  candidate: 'a46cd4f5494164b691b50b76de82ee39c123ea6d',
};
export const rooms = ['control','direct','unassigned','static','probe','full'];
export const matrix = [...rooms,...Object.keys(loads)];
export const order = i => i%2 ? ['candidate','baseline'] : ['baseline','candidate'];
