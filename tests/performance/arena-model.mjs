// G1 stand-in. Coordinates are in metres. Simulation never reads the presentation clock.
export const seed = 9101;
const normal = { actors: 2, shots: 2, emitters: 1, lights: 1 };
const stress = { actors: 64, shots: 128, emitters: 16, lights: 8 };
export const loads = { normal, ...Object.fromEntries(Object.keys(normal).map(key =>
  [key, { ...normal, [key]: stress[key] }])), stress,
  overload: { actors: 128, shots: 256, emitters: 64, lights: 16 },
};

export function arena(load) {
  let state = seed;
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  const actors = Array.from({ length: load.actors }, (_, i) => ({
    side: i % 2 ? 1 : -1, lane: (Math.floor(i / 2) % 8 - 3.5) * 0.88,
    rank: Math.floor(i / 16), phase: random() * 6, hits: 0,
  }));
  const shots = Array.from({ length: load.shots }, () => ({ active: false }));
  const events = [];
  let tick = -1;
  function step() {
    tick++;
    const phase = tick % 120;
    for (const a of actors) {
      const angle = a.phase + tick * Math.PI / 60;
      a.x = a.side * (2.3 + a.rank * 0.8 + Math.cos(angle) * 0.55);
      a.z = (actors.length === 2 ? 0 : a.lane) + Math.sin(angle) * 0.65;
    }
    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i];
      if (phase === 12) {
        const from = i % actors.length;
        shot.target = Math.floor(random() * actors.length / 2) * 2 + 1 - from % 2;
        shot.start = actors[from].x;
        shot.lane = actors[from].z;
        shot.arc = random() * 1.5;
        shot.active = true;
        events.push([tick, 'fire', i, from, shot.target]);
      }
      if (!shot.active) continue;
      const target = actors[shot.target];
      const t = (phase - 12) / 72;
      shot.x = shot.start + (target.x - shot.start) * t;
      shot.z = shot.lane + (target.z - shot.lane) * t;
      shot.y = 0.6 + shot.arc * 4 * t * (1 - t);
      if (phase === 84) {
        shot.active = false;
        target.hits++;
        events.push([tick, 'hit', i, shot.target]);
      }
    }
  }
  return { actors, shots, events, step };
}

export function replay(load, hz) {
  const model = arena(load);
  let ticks = 0;
  for (let frame = 1; frame <= 14 * hz; frame++) {
    while (ticks < Math.floor(frame * 60 / hz)) {
      model.step();
      ticks++;
    }
  }
  return model;
}
