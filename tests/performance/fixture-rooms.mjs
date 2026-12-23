/* global window */
import './final-review.mjs';
import { motion } from './sustained-room.mjs';

window.fixtureRoom = mode => {
  const tasks = mode === 'control' || mode === 'direct' ? ['still', 'table', 'camera'] : ['table'];
  return window.finalReview(mode, mode === 'direct', { tasks, motion });
};
