import { forwardColor } from './functions/color';
import type { ShaderModuleSettings } from '../ShaderBuilder/Types';
import { encodeCoat } from './functions/coat';
import { decodeNormalMap, mappedNormal } from './functions/tangent';
import { octFold, packSurface } from './functions/pbr';

const fragmentOut = (lit: boolean, bloom: boolean) => {
  if (lit) {
    return /*wgsl*/`
    struct FragmentOut {
      @location(0) color: vec4f,
      @location(1) position: vec4f,
      @location(2) normal: vec4f,
    }        
    `
  }

  return bloom ?
    /*wgsl*/`
    struct FragmentOut {
      @location(0) color: vec4f,
      @location(1) bright: vec4f,
      @location(2) normal: vec4f,
    }        
    `
    : ''
}

const store = (settings: ShaderModuleSettings, bloom: boolean, emitBloom: boolean) => {
  const { lit, model, tangents, coat } = settings;
  const normal = tangents
    ? 'mappedNormal(vertexOut.normal.xyz, vertexOut.tangent, surfaceNormal)'
    : 'vertexOut.normal.xyz';
  if (lit) {
    let surface = `
    out.color = fragOut;
    out.normal = select(-1.0, 1.0, frontFacing) * vertexOut.normal;`;
    if (model === 'pbr') {
      surface = coat ? `
    let fields = encodeCoat(surfaceMetallic, surfaceRoughness, surfaceOcclusion, surfaceCoat.x, surfaceCoat.y);
    out.color = vec4f(saturate(fragOut.rgb), fields.z);
    out.normal = vec4f(packNormal(${normal}, frontFacing), fields.xy);` : `
    out.color = vec4f(saturate(fragOut.rgb), saturate(surfaceOcclusion));
    out.normal = packSurface(${normal}, frontFacing, surfaceMetallic, surfaceRoughness);`;
    }
    return /*wgsl*/`
    var out: FragmentOut;
    out.position = vertexOut.fragPos;
    out.position.w = vertexOut.id;
    ${surface}
    return out;
    `
  }

  return bloom
    ? (
      /*wgsl*/`
      var out: FragmentOut;

      out.color = forwardColor(fragOut);

      // Compute relative luminance (coefficients from https://www.w3.org/TR/AERT/#color-contrast
      // Take into account the alpha channel to support the fading out of the material.
      var luminance = dot(out.color.rgb * out.color.a, vec3f(0.299, 0.587, 0.114));
    
      if (${emitBloom} && luminance > 1.0) {
        out.bright = out.color;
      }
      else {
        out.bright = vec4(0.0, 0.0, 0.0, 1.0);
      }
    
      return out;          
      `
    )
    : 'return forwardColor(fragOut);'
}

export const getFragmentStage = (
  body: string, settings: ShaderModuleSettings, bloom: boolean, emitBloom = true,
): string => {
  const { lit, model } = settings;
  const pbr = model === 'pbr';
  return /*wgsl*/`
    ${pbr ? octFold + packSurface : ''}
    ${pbr && settings.coat ? encodeCoat : ''}
    ${settings.decodeNormals ? decodeNormalMap : ''}
    ${settings.tangents ? mappedNormal : ''}
    ${lit ? '' : forwardColor}
    ${fragmentOut(lit, bloom)}

    @fragment
    fn fs(vertexOut: VertexOut${lit ? ', @builtin(front_facing) frontFacing: bool' : ''})
      -> ${lit || bloom ? 'FragmentOut' : '@location(0) vec4f'}
    {
      ${
        body
          ? body
          : 'var fragOut = vertexOut.color;'
      }

      ${store(settings, bloom, emitBloom)}
    }
  `
}
