import type SceneNode from '../../Scene/Types/SceneNode';
import type { IndirectBake } from './Bake';
import { prepareReceivers, resolveReceivers } from './Receivers';

const budget = 32*1024*1024;
type Receivers = Awaited<ReturnType<typeof prepareReceivers>>;

export class IndirectRuntime {
  readonly layout: GPUBindGroupLayout;
  private owned: (GPUBuffer | GPUTexture)[] = [];
  private receivers?: Receivers;
  private target?: GPUTexture;
  private targetView?: GPUTextureView;
  private buffers!: { probes: GPUBuffer; hybrid: GPUBuffer; data: GPUBuffer; mask: GPUBuffer };
  private group?: GPUBindGroup;
  private bytes = 0;
  private enabled = false;

  get draws() { return this.enabled ? this.receivers?.draws ?? 0 : 0; }
  get residentBytes() { return this.bytes + (this.target ? this.target.width*this.target.height*8 : 0); }

  private constructor(private device: GPUDevice, readonly root: SceneNode) {
    this.layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
      ...[1,2].map(binding => ({ binding, visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: 'read-only-storage' as const } })),
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    ] });
  }

  private reserve(bytes: number) {
    if (this.bytes+bytes > budget) throw new RangeError('Indirect lighting budget exceeded');
    this.bytes += bytes;
  }

  private upload = (data: Float32Array | Uint32Array | Uint16Array, usage: GPUBufferUsageFlags) => {
    const size = Math.max(16, Math.ceil(data.byteLength/4)*4);
    this.reserve(size);
    const buffer = this.device.createBuffer({ size, usage, mappedAtCreation: true });
    this.owned.push(buffer);
    new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
    buffer.unmap();
    return buffer;
  };

  static async prepare(device: GPUDevice, root: SceneNode, bake: IndirectBake, maps: boolean) {
    const runtime = new IndirectRuntime(device,root);
    try {
      const { atlas, field, levels, visibility } = bake;
      if (maps && atlas.mapped) {
        const groups = resolveReceivers(root,bake);
        runtime.reserve(atlas.pageBytes);
        const texture = device.createTexture({ size: [atlas.size,atlas.size], format: 'rgba16float',
          mipLevelCount: levels.length, usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
        runtime.owned.push(texture);
        levels.forEach((data,mipLevel) => {
          const size = atlas.size >> mipLevel;
          const packed = new Float16Array(data.length);
          for (let i = 0; i < packed.length; i++) packed[i] = Math.min(65504,data[i]);
          device.queue.writeTexture({ texture, mipLevel }, packed, { bytesPerRow: size*8 }, [size,size]);
        });
        runtime.receivers = await prepareReceivers(device,groups,texture.createView(),runtime.upload);
      }
      if (!field && !runtime.receivers) throw new Error('No indirect receivers');
      const params = new Float32Array(12);
      const flags = new Uint32Array(params.buffer);
      if (field) {
        params.set(field.min);
        params.set(field.max,4);
        flags.set(field.size,8);
        flags[11] = field.count;
      }
      flags[7] = +bake.replacesEnvironmentDiffuse;
      const storage = GPUBufferUsage.STORAGE;
      const data = runtime.upload(field?.data ?? new Float32Array(4),storage);
      const mask = runtime.upload(visibility,storage);
      const header = runtime.upload(params,GPUBufferUsage.UNIFORM);
      flags[3] = 1;
      const hybrid = runtime.receivers ? runtime.upload(params,GPUBufferUsage.UNIFORM) : header;
      runtime.buffers = { probes: header, hybrid, data, mask };
      return runtime;
    } catch (error) {
      runtime.destroy();
      throw error;
    }
  }

  current() { return this.receivers?.current() ?? true; }

  render(encoder: GPUCommandEncoder, frame: GPUBindGroup, depth: GPUTextureView, width: number, height: number) {
    this.enabled = !!this.receivers && this.bytes+width*height*8 <= budget;
    const w = this.enabled ? width : 1, h = this.enabled ? height : 1;
    if (!this.target || this.target.width !== w || this.target.height !== h) {
      this.target?.destroy();
      this.target = this.device.createTexture({ size: [w,h], format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      this.targetView = this.target.createView();
      const { probes, data, mask, hybrid } = this.buffers;
      this.group = this.device.createBindGroup({ layout: this.layout, entries: [
        { binding: 0, resource: { buffer: this.enabled ? hybrid : probes } },
        { binding: 1, resource: { buffer: data } },
        { binding: 2, resource: { buffer: mask } },
        { binding: 3, resource: this.targetView },
      ] });
    }
    if (this.enabled) this.receivers!.render(encoder,frame,depth,this.targetView!);
    return this.group!;
  }

  destroy() {
    this.target?.destroy();
    for (const resource of this.owned) resource.destroy();
    this.owned = [];
    this.receivers = undefined;
    this.group = undefined;
    this.target = undefined;
    this.targetView = undefined;
    this.bytes = 0;
  }
}
