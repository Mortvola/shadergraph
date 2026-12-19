import { runInAction } from 'mobx';

// Exercise the settings reaction in an isolated viewport without queuing scene saves.
export function showBackground(scene, visible) {
  const backgroundMode = visible ? 'Environment' : 'Default';
  runInAction(() => {
    scene.environmentState = { ...scene.environmentState, environment: { ...scene.environment, backgroundMode } };
  });
}
