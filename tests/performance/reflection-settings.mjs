export const leather = { 791: 675, 793: 677, 796: 680, 797: 681 };
export const piano = [834,835,837,838,839,840,841,842,849];
export const table = [836,843,847];
const local = { enabled: true,sizeX: 1.7,sizeY: 2.2,sizeZ: 1.7,intensity: 1,fadeDistance: 0.25 };
const adjusted = { fixture: true,overhead: true,box: { ...local,intensity: 1.5 },center: [0,1.1,0.55] };
export const trials = {
  control: {},
  polish: { piano: [0.35,0.95,0.12], table: [0.38,1,0.17], leather: [5,0.42,0.45,0.28] },
  scoped: { fixture: true,box: local,center: [0,1.1,0.55] },
  adjusted,
  focused: { ...adjusted,motion: true,box: { ...local,intensity: 3.5 } },
  wider: { ...adjusted,motion: true,box: { ...local,sizeX: 2.2,sizeZ: 2.6,intensity: 2 } },
  room: { fixture: true,overhead: true },
  smooth: { ...adjusted, table: [0.45,0.95,0.23] },
};
export const targets = [['piano'],['drawer'],['tableHighlights','sofaHighlights']];
export const selected = 'wider';
