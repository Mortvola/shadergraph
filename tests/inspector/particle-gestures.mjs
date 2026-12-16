import { bindInspectorField } from '../../src/Inspector/Fields/Binding';
import { particleFields } from '../../src/Inspector/Fields/ParticleFields';
import { fixture } from './fixture.mjs';

const high = () => 1;
const owner = node => node.sceneObject.components.ParticleSystem;
const placements = scene => scene.root.children.map(rig => rig.children[0]);

// Select the second curve or gradient deterministically. Check the prepared
// sampler, so changing only the Inspector's copy cannot pass these checks.
const gestures = {
  rate: {
    target: p => p.emissions.rate,
    sample: runtime => runtime.emissionRate,
    expected: n => n + 10,
  },
  lifetime: {
    target: p => p.lifetime.curve[1],
    sample: runtime => runtime.samplers.lifetime(0, high),
    expected: n => n / 64,
  },
  startSize: {
    target: p => p.startSize.values[1].curve[1],
    sample(runtime, out) {
      runtime.samplers.startSize(0, high, out);
      return out[1];
    },
    expected: n => n / 64,
  },
  startColor: {
    target: p => p.startColor.gradients[1],
    sample(runtime, out) {
      runtime.samplers.startColor(0.125, high, out);
      return out[3];
    },
    // Move the middle opacity key. At t=1/8 the first segment runs from 0 to 1.
    expected: n => 0.125 / (0.25 + n / 128),
  },
  bursts: {
    target: p => p.emissions.bursts.get()[1].count.curve[1],
    sample: runtime => runtime.samplers.bursts[1].count(0, high),
    expected: n => n,
  },
};

export async function particleGesture(name) {
  const server = fixture([{ sceneObjectId: 6, type: 'ParticleSystem', props: {
    emissions: { rate: 2, bursts: [0, 1].map(time => ({
      time, count: { type: 'RandomCurve', curveRange: [0, 64] }, cycles: 1, interval: 1, probability: 1,
    })) },
    lifetime: { type: 'RandomCurve', curveRange: [0, 1] },
    startSize: { type: 'RandomCurve', separateAxes: true, values: [{}, {}, {}] },
    startColor: { type: 'RandomGradient', gradients: [0, 1].map(() => ({
      alphaKeys: [0, 0.75, 1].map((position, id) => ({ id, position, value: id === 1 ? 1 : 0 })),
      colorKeys: [0, 1].map(id => ({ id, position: id, value: [1, 1, 1] })),
    })) },
  } }]);
  const scene = await server.load();
  if (!scene.root) throw new Error(scene.treeError);
  const [node, sibling] = placements(scene);
  const props = owner(node);
  const field = bindInspectorField(node, particleFields[name], props);
  const { target, sample, expected } = gestures[name];
  const out = [0, 0, 0, 0];
  const read = (placement = node) => sample(placement.particleRuntime, out);
  const original = read();
  let active;

  function begin() {
    if (!field.begin()) throw new Error('Cannot begin ' + name);
    active = target(props);
  }
  function move(n) {
    if (name === 'rate') return field.preview(expected(n));
    if (name === 'startColor') {
      props.startColor.editWithoutAutosave(() => active.moveAlphaKey(1, 0.25 + n / 128));
    } else {
      active.updatePoint(0, { ...active.points[0], y: n / 64 }, field.override, false);
    }
    return field.previewApplied();
  }
  function verify(n) {
    if (target(props) !== active || !field.pendingOverride || field.override || !scene.canUndoScene
      || read(sibling) !== original || !(Math.abs(read() - expected(n)) < 1e-6) || server.writes.length) {
      throw new Error('Invalid particle preview for ' + name);
    }
  }
  return { server, scene, node, sibling, field, begin, move, verify, read, expected, original,
    sameTarget: () => target(props) === active,
    reload: async () => placements(await server.load()).map(read),
  };
}

// Guard the preview path separately from timing. Setup and persistence may still serialize the component.
export async function verifyParticleGestures(check) {
  const counts = {};
  for (const name of Object.keys(gestures)) {
    const g = await particleGesture(name);
    const { scene, node, field, server, original } = g;
    const props = owner(node);
    const runtime = node.particleRuntime;
    runtime.update({ startSpeed: { value: [17, 17] } });
    const speed = runtime.samplers.startSpeed;
    const unchanged = () => runtime.samplers.startSpeed === speed && speed(0, high) === 17;
    const matches = value => Math.abs(g.read() - value) < 1e-6;

    g.begin();
    const serialize = props.toDescriptor;
    counts[name] = 0;
    props.toDescriptor = function(overridesOnly) {
      counts[name]++;
      return serialize.call(this, overridesOnly);
    };
    try {
      for (let n = 1; n <= 32; n++) {
        check(g.move(n), name + ' rejected a drag');
        g.verify(n);
        check(unchanged(), name + ' disturbed an unrelated live sampler');
      }
    } finally {
      props.toDescriptor = serialize;
    }
    check(counts[name] === 0, name + ' serialized the whole component during a drag');
    field.cancel();
    await scene.pendingSaves;
    check(matches(original) && unchanged() && !field.override && !field.pendingOverride
      && !scene.canUndoScene && !server.writes.length, name + ' cancellation leaked');

    g.begin();
    for (const n of [9, 18, 27]) {
      check(g.move(n), name + ' rejected a second drag');
      g.verify(n);
    }
    field.commit();
    await scene.pendingSaves;
    const final = g.expected(27);
    check(g.sameTarget() && matches(final) && unchanged() && field.override && !scene.saveErrors.size
      && server.writes.length === 1 && scene.canUndoScene, name + ' failed to commit once');
    const [saved, other] = await g.reload();
    check(Math.abs(saved - final) < 1e-6 && other === original, name + ' lost placement isolation on reload');
    node.resetRuntime();
    check(matches(final) && runtime.samplers.startSpeed(0, high) !== 17, name + ' reset lost authored settings');
    await scene.stepSceneHistory('undo');
    check(matches(original) && !field.override && !scene.canUndoScene && scene.canRedoScene, name + ' undo failed');
    await scene.stepSceneHistory('redo');
    check(matches(final) && field.override && !scene.canRedoScene && !scene.saveErrors.size
      && g.read(g.sibling) === original, name + ' redo failed');
    field.dispose();
  }
  return counts;
}
