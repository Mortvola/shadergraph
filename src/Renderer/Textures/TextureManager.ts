import { runInAction } from 'mobx';
import Http from '../../Http/src';
import { gpu } from '../Gpu';
import Texture from './Texture';

type TextureMeta = {
  name: string,
  flipY: boolean,
}

class TextureManager {
  private textures: Map<number, Texture> = new Map();

  private pendingTextures: Map<number, Promise<Texture | undefined>> = new Map();

  private fallbackTexture: GPUTexture | undefined;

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

  public async setFlipY(texture: Texture, flipY: boolean): Promise<void> {
    if (texture.updatingFlipY || texture.flipY === flipY) {
      return;
    }

    runInAction(() => { texture.updatingFlipY = true; });
    try {
      const image = await this.loadImage(texture.id);
      if (!image) {
        throw new Error('Could not reload the texture image.');
      }

      try {
        const target = texture.texture;
        if (image.width !== target.width || image.height !== target.height) {
          throw new Error('The texture size changed. Reload the editor and try again.');
        }

        const response = await Http.patch(`/api/textures/${texture.id}`, { flipY });
        if (!response.ok) {
          throw new Error(await response.errorMessage('Could not save Flip Y.'));
        }

        this.copyImage(image, target, flipY);
        runInAction(() => { texture.flipY = flipY; });
      }
      finally {
        image.close();
      }
    }
    finally {
      runInAction(() => { texture.updatingFlipY = false; });
    }
  }

  public getFallbackTexture(): GPUTexture {
    if (!this.fallbackTexture) {
      const texture = gpu.device.createTexture({
        label: 'Missing material texture',
        format: 'rgba8unorm',
        size: [1, 1],
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      gpu.device.queue.writeTexture(
        { texture },
        new Uint8Array([255, 0, 255, 255]),
        {},
        [1, 1],
      );
      this.fallbackTexture = texture;
    }

    return this.fallbackTexture;
  }

  private async downloadTexture(id: number): Promise<Texture | undefined> {
    const response = await Http.get<TextureMeta>(`/api/textures/${id}`);
    if (!response.ok) {
      return undefined;
    }

    const body = await response.body();
    const gpuTexture = await this.retrieveTexture(id, body.flipY);
    if (!gpuTexture) {
      return undefined;
    }

    const texture = new Texture(id, body.name, body.flipY, gpuTexture);
    this.textures.set(id, texture);
    return texture;
  }

  private async loadImage(id: number): Promise<ImageBitmap | undefined> {
    const response = await Http.get(`/api/textures/${id}/file`);
    if (response.ok) {
      return createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
    }
  }

  private copyImage(image: ImageBitmap, texture: GPUTexture, flipY: boolean): void {
    gpu.device.queue.copyExternalImageToTexture(
      { source: image, flipY },
      { texture },
      { width: image.width, height: image.height },
    );
  }

  private async retrieveTexture(id: number, flipY: boolean): Promise<GPUTexture | undefined> {
    const image = await this.loadImage(id);
    if (!image) {
      return undefined;
    }

    try {
      const texture = gpu.device.createTexture({
        format: 'rgba8unorm',
        size: { width: image.width, height: image.height },
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.copyImage(image, texture, flipY);
      return texture;
    }
    finally {
      image.close();
    }
  }
}

export const textureManager = new TextureManager()

export default TextureManager;
