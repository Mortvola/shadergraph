import { omitFont } from '../browser.mjs';
import { planarBuild } from '../rendering/planar-build.mjs';

// Reserve four additional timestamp pairs. The SSR hook forwards the frame
// recorder to the wrapped combine. Keep cube capture intact in all SSR builds.
export function hooks(mode) {
  return [omitFont, {
    name: 'reflection-review', enforce: 'pre',
    transform(code, id) {
      if (id.endsWith('/Renderer/GpuTiming.ts')) {
        return code.replace('viewportPasses.length +', 'viewportPasses.length + 4 +');
      }
      if (mode === 'mirror' || id.endsWith('/Renderer/RenderPasses/RenderPass.ts')) {
        return planarBuild.transform(code, id);
      }
      if (id.endsWith('/Renderer/Renderer.ts')) {
        return code.replace('this.combinePass!.render(', `
          this.combinePass!.studyTiming = timedFrame;
          this.combinePass!.render(`);
      }
    },
  }];
}
