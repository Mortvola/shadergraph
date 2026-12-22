import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

export const reference = JSON.parse(readFileSync(new URL('rendering-r7.7.json',import.meta.url)));
export function checkFrame({ i, mode, metadata, png, webp }) {
  const { common, cameras, trials, controls } = reference;
  const pair = trials[0].pairs[i];
  const bake = mode === 'baked' ? pair.baked.bake : common.bake;
  const lights = Object.fromEntries(Object.entries(metadata.lights).filter(([,light]) => light.enabled));
  assert.deepEqual({ ...metadata, lights },{ ...common, ...cameras[i], bake },
    'Camera or lighting mismatch '+mode+' '+i);
  if (mode !== 'original') assert.equal(png,pair[mode].hash);
  assert.equal(webp,mode === 'original' ? controls[0].hashes[i] : trials[0].hashes[mode+'-'+(i+1)]);
}

const near = (value,target,tolerance) => assert(Math.abs(value-target) <= tolerance,
  'Expected '+target+' ± '+tolerance+', received '+value);

export function checkChart({ ramp, diffuseControl, samples: { pbr, legacy } }) {
  assert.deepEqual(ramp,[0.02,0.09,0.18,0.36,0.72]);
  assert.deepEqual(diffuseControl.map(p => p.distance),[1,2,4,8]);
  for (const { distance, diffuse, specular } of diffuseControl) {
    near(diffuse,0.18*0.96/(Math.PI*distance**2),1e-6);
    near(specular,0.01/(Math.PI*distance**2),1e-6);
  }
  for (const model of [pbr,legacy]) {
    for (const name of ['dark','neutral','far','angled','exposed','tinted']) {
      assert.equal(model[name].length,ramp.length);
      for (const patch of model[name]) {
        assert(patch.scene.every(Number.isFinite));
        if (name !== 'tinted') assert.equal(new Set(patch.p3).size,1);
      }
    }
    assert.deepEqual(model.exposed.map(p => p.scene),model.neutral.map(p => p.scene));
  }
  const card = pbr.neutral[2];
  assert.deepEqual(pbr.dark[2].scene,[0,0,0]);
  assert(legacy.dark[2].Y > 0);
  near(card.scene[0],(0.18*0.96+0.01)/Math.PI,0.0005);
  near(pbr.far[2].scene[0]/card.scene[0],0.25,0.002);
  // At 60 degrees the specular contribution changes with the Smith visibility term.
  const f = 0.04+0.96*(1-Math.cos(Math.PI/6))**5;
  near(pbr.angled[2].scene[0],0.5*((1-f)*0.18+f/3)/Math.PI,0.0005);
  const exposed = pbr.exposed[2], tinted = pbr.tinted[2];
  near(exposed.Y/card.Y,2,0.04);
  near(exposed.rg,card.rg,0.01);
  near(exposed.bg,card.bg,0.01);
  near(tinted.Y,card.Y,0.001);
  near(tinted.rg,1.52,0.04);
  near(tinted.bg,0.60,0.04);
  assert(legacy.angled[4].max[0] > 1);
}
