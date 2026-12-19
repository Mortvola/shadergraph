import { runInAction } from 'mobx';
import Http from '../../Http/src';
import { gpu } from '../Gpu';
import Texture from './Texture';
import { textureViewFormat, type TextureInterpretation } from './TextureInterpretation';

type TextureMeta = {
  name: string,
  flipY: boolean,
}

class TextureManager {
  private textures: Map<number, Texture> = new Map();

  private pendingTextures: Map<number, Promise<Texture | undefined>> = new Map();

  private flatNormalTexture?: GPUTexture;
  private fallbackTexture: GPUTexture | undefined;

  public cached(id: number) {
    return this.textures.get(id);
  }

  public async get(id: number): Promise<Texture | undefined> {
    const texture = this.textures.get(id);
    if (texture) {
      return texture;
    }

    const existingRequest = this.pendingTextures.get(id);
    if (existingRequest) {
      return existingRequest;
    }

    const request = this.downloadTexture(id);
    this.pendingTextures.set(id, request);
    try {
      return await request;
    }
    finally {
      this.pendingTextures.delete(id);
    }
  }

  private uploads = new WeakMap<Texture, Promise<void>>();
  private views = new WeakMap<GPUTexture, Map<GPUTextureFormat, GPUTextureView>>();

  // Serialize first uploads and Flip Y per asset so late decodes never restore the old orientation.
  private async enqueue(texture: Texture, work: () => Promise<void>) {
    const previous = this.uploads.get(texture);
    const next = previous ? previous.then(work, work) : work();
    this.uploads.set(texture, next);
    try {
      await next;
    } finally {
      if (this.uploads.get(texture) === next) this.uploads.delete(texture);
    }
  }

  private view(texture: GPUTexture, format: GPUTextureFormat) {
    let views = this.views.get(texture);
    if (!views) {
      views = new Map();
      this.views.set(texture, views);
    }
    let view = views.get(format);
    if (!view) {
      view = texture.createView({ format });
      views.set(format, view);
    }
    return view;
  }

  public async getView(id: number, interpretation: TextureInterpretation) {
    const asset = await this.get(id);
    if (!asset) return;
    const explicit = interpretation !== 'legacy';
    const key = explicit ? 'explicitTexture' : 'texture';
    if (!asset[key]) {
      await this.enqueue(asset, async () => {
        if (asset[key]) return;
        const image = await this.decode(await this.loadFile(id), explicit);
        try {
          const texture = gpu.device.createTexture({
            format: 'rgba8unorm',
            viewFormats: explicit ? ['rgba8unorm-srgb'] : [],
            size: { width: image.width, height: image.height },
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
          });
          try {
            this.copyImage(image, texture, asset.flipY);
            asset[key] = texture;
          } catch (error) {
            texture.destroy();
            throw error;
          }
        } finally {
          image.close();
        }
      });
    }
    return this.view(asset[key]!, textureViewFormat(interpretation));
  }

  public async setFlipY(texture: Texture, flipY: boolean): Promise<void> {
    if (texture.updatingFlipY || texture.flipY === flipY) return;
    runInAction(() => { texture.updatingFlipY = true; });
    try {
      await this.enqueue(texture, async () => {
        const updates = new Map<GPUTexture, ImageBitmap>();
        try {
          const file = texture.texture || texture.explicitTexture ? await this.loadFile(texture.id) : null;
          if (file && texture.texture) updates.set(texture.texture, await this.decode(file, false));
          if (file && texture.explicitTexture) updates.set(texture.explicitTexture, await this.decode(file, true));
          for (const [target, image] of updates) {
            if (image.width !== target.width || image.height !== target.height) {
              throw new Error('The texture size changed. Reload the editor and try again.');
            }
          }
          const response = await Http.patch(`/api/textures/${texture.id}`, { flipY });
          if (!response.ok) {
            throw new Error(await response.errorMessage('Could not save Flip Y.'));
          }
          for (const [target, image] of updates) this.copyImage(image, target, flipY);
          runInAction(() => { texture.flipY = flipY; });
        } finally {
          for (const image of updates.values()) image.close();
        }
      });
    } finally {
      runInAction(() => { texture.updatingFlipY = false; });
    }
  }

  public getFallbackView(normal = false) {
    return this.view(this.getFallbackTexture(normal), 'rgba8unorm');
  }

  public getFallbackTexture(normal = false): GPUTexture {
    const key = normal ? 'flatNormalTexture' : 'fallbackTexture';
    if (!this[key]) {
      const texture = gpu.device.createTexture({
        label: 'Missing material texture',
        format: 'rgba8unorm',
        size: [1, 1],
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      gpu.device.queue.writeTexture(
        { texture },
        new Uint8Array(normal ? [128, 128, 255, 255] : [255, 0, 255, 255]),
        {},
        [1, 1],
      );
      this[key] = texture;
    }

    return this[key];
  }

  private async downloadTexture(id: number): Promise<Texture | undefined> {
    const response = await Http.get<TextureMeta>(`/api/textures/${id}`);
    if (!response.ok) {
      return undefined;
    }

    const body = await response.body();
    const texture = new Texture(id, body.name, body.flipY);
    this.textures.set(id, texture);
    return texture;
  }

  private async loadFile(id: number) {
    const response = await Http.get(`/api/textures/${id}/file`);
    if (!response.ok) throw new Error('Could not load the texture image.');
    return response.blob();
  }

  private decode(file: Blob, explicit: boolean) {
    return createImageBitmap(file, {
      colorSpaceConversion: 'none',
      premultiplyAlpha: explicit ? 'none' : 'default',
    });
  }

  private copyImage(image: ImageBitmap, texture: GPUTexture, flipY: boolean): void {
    gpu.device.queue.copyExternalImageToTexture(
      { source: image, flipY },
      { texture, premultipliedAlpha: false },
      { width: image.width, height: image.height },
    );
  }
}

export const textureManager = new TextureManager()

export default TextureManager;
