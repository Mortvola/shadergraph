import { standardPbr } from './descriptors/StandardPbr';
import Http from '../../Http/src';
import type { ShaderRecord } from '../Types';

class ShaderManager {
  shaders: Map<number, ShaderRecord> = new Map([[standardPbr.id, standardPbr]]);

  pendingShader: Map<number, Promise<ShaderRecord | undefined>> = new Map();

  async getShader(id: number): Promise<ShaderRecord | undefined> {
    if (id === standardPbr.id) return standardPbr;
    const cached = this.shaders.get(id);
    if (cached) {
      return cached;
    }
    const pending = this.pendingShader.get(id);
    if (pending) {
      return pending;
    }

    const request = (async () => {
      const response = await Http.get<ShaderRecord>(`/api/shader-descriptors/${id}`);
      if (response.ok) {
        const record = await response.body();
        const current = this.shaders.get(id) ?? record;
        this.shaders.set(id, current);
        return current;
      }
    })();
    this.pendingShader.set(id, request);
    try {
      return await request;
    } finally {
      this.pendingShader.delete(id);
    }
  }
}

export const shaderManager = new ShaderManager()
