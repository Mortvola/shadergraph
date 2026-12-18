/* global document, Event, fetch */
import Http from '../../src/Http/src';
import { gpu } from '../../src/Renderer/Gpu';
import ShaderGraph from '../../src/Renderer/ShaderBuilder/ShaderGraph';
import Material from '../../src/Renderer/Materials/Material';
import { DrawableType } from '../../src/Renderer/Drawables/DrawableInterface';
import { textureManager } from '../../src/Renderer/Textures/TextureManager';
import { store } from '../../src/State/store';
import { check, settle } from '../inspector/input.mjs';
import { surfaceShader } from './showcase/studio.mjs';
import { verifySamples } from './texture-interpretation.mjs';

// 1 x 2 RGBA PNG. The bottom pixel contains blue under zero alpha.
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAYAAACZgbYnAAAAEklEQVR4nGNocGBIYGBg+M8AAArIAiBWSlYeAAAAAElFTkSuQmCC';

export async function verifyTextureSampling({ open, button, ready, until, saves }) {
  const file = await (await fetch('data:image/png;base64,' + png)).blob();
  const { get, patch } = Http;
  const source = surfaceShader(41);
  const { nodes, edges } = source.graphDescriptor.fragment;
  nodes.push({ ...nodes[1], id: 4, y: 350, settings: { ...nodes[1].settings, interpretation: 'linear' } });
  edges.push([{ id: 1, port: 'Surface' }, { id: 4, port: 'texture' }],
    [{ id: 4, port: 'r' }, { id: 3, port: 'a' }]);
  let reads = 0;
  Http.get = async url => {
    if (url === '/api/textures-list') return { ok: true, body: async () => [{ id: 41, name: 'Test' }] };
    check(/^\/api\/textures\/4[12](\/file)?$/.test(url), 'Unexpected texture URL ' + url);
    return {
      ok: true, body: async () => ({ name: 'Test', flipY: false }),
      blob: async () => { reads++; return file; },
    };
  };
  try {
    await open(source);
    const sample = () => store.graph.graph.fragment.nodes.find(n => n.id === 2);
    document.querySelector('[aria-label="SampleTexture settings"]').click();
    await settle();
    const select = document.querySelector('option[value="srgb"]').parentElement;
    check(select.value === 'legacy', 'Missing legacy UI default');
    select.value = 'srgb';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await ready();
    check(sample().interpretation === 'srgb' && !button('Undo').disabled, 'Missing sampling history');
    button('Undo').click();
    await ready();
    check(sample().interpretation === 'legacy', 'Sampling undo');
    button('Redo').click();
    await ready();
    check(sample().interpretation === 'srgb', 'Sampling redo');
    const count = saves.length;
    button('Save').click();
    await until(() => saves.length > count, 'Missing texture settings save');
    const saved = saves.at(-1).descriptor;
    check(saved.properties.length === 1, 'Generated bindings leaked into the shader');
    await open(saved);
    check(sample().interpretation === 'srgb', 'Sampling reopen');

    const material = await Material.create(DrawableType.Mesh, [], { shaderDescriptor: saved });
    const props = material.fragBindings.stageBindings.properties;
    const slots = props.filter(p => p.textureBinding);
    check(slots.length === 2 && props.filter(p => p.value.dataType === 'sampler').length === 1,
      'Expected two views and one shared sampler');
    const [code] = new ShaderGraph(saved).generateShaderCode(DrawableType.Mesh, []);
    for (const { textureBinding } of slots) {
      check(code.includes('textureSample(' + textureBinding.name + ','), 'Unused ' + textureBinding.interpretation);
    }
    const repeated = JSON.parse(JSON.stringify(saved));
    repeated.graphDescriptor.fragment.nodes.find(n => n.id === 4).settings.interpretation = 'srgb';
    const [, , shared] = new ShaderGraph(repeated).generateShaderCode(DrawableType.Mesh, []);
    check(shared.filter(p => p.textureBinding).length === 1, 'Duplicate binding for repeated color sample');
    const views = Object.fromEntries(slots.map((p, i) => [p.textureBinding.interpretation, material.textures[i]]));
    check(views.linear && views.srgb && reads === 2, 'Unexpected legacy or explicit uploads ' + reads);
    await verifySamples(gpu.device, check, views.linear, views.srgb);
    const asset = await textureManager.get(41);
    const legacy = await textureManager.getView(41, 'legacy');
    Http.patch = async (url, body) => {
      check(url === '/api/textures/41' && body.flipY, 'Incorrect orientation save');
      return { ok: true };
    };
    await textureManager.setFlipY(asset, true);
    check(asset.flipY && reads === 3 && legacy === await textureManager.getView(41, 'legacy'), 'Flip Y refresh');
    await verifySamples(gpu.device, check, views.linear, views.srgb, true);
    await material.updateTextures([{ name: 'Surface', value: { dataType: 'texture2D', value: 42 } }]);
    check(reads === 4 && !material.hasMissingTextures, 'Override should upload one image');
    for (const [i, slot] of slots.entries()) {
      const mode = slot.textureBinding.interpretation;
      check(material.textures[i] !== views[mode] && material.textures[i] === await textureManager.getView(42, mode),
        'Incorrect override view ' + mode);
    }
    check(!(await textureManager.get(42)).texture, 'Unused legacy allocation');
    Http.patch = async () => ({ ok: false, errorMessage: async () => 'Rejected' });
    const failure = await textureManager.setFlipY(asset, false).catch(error => error.message);
    check(failure === 'Rejected' && asset.flipY && !asset.updatingFlipY, 'Rejected flip changed the asset');
    await verifySamples(gpu.device, check, views.linear, views.srgb, true);
  } finally {
    Http.get = get;
    Http.patch = patch;
  }
}
