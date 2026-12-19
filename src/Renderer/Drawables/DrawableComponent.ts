import type { GeometryLease } from '../GeometryManager';
import type MaterialRuntime from '../Materials/MaterialRuntime';
import type Material from '../Materials/Material';
import type { Vec4} from 'wgpu-matrix';
import { vec4 } from 'wgpu-matrix';
import type DrawableInterface from './DrawableInterface';
import type { DrawableComponentInterface } from '../Types';
import { ComponentType } from '../Types';
import type { MaterialDescriptor } from '../Materials/MaterialDescriptor';
import { materialManager } from '../Materials/MaterialManager';
import Component from './Component';

class DrawableComponent extends Component implements DrawableComponentInterface {
  name = '';

  drawable: DrawableInterface;

  private shared: Material;
  materialRuntime?: MaterialRuntime;
  geometryLease?: GeometryLease;
  emitter?: object;

  private assignment = 0;

  set material(value: Material) {
    const revision = ++this.assignment;
    const pending = this.drawable.resource && value.bindGeometry(this.drawable.resource);
    if (!pending) {
      this.shared = value;
      return;
    }
    void pending.then(() => {
      if (revision === this.assignment) this.shared = value;
    }).catch(error => {
      if (revision === this.assignment) console.error('Could not prepare normal mapping.', error);
    });
  }

  get authoredMaterial() { return this.shared; }

  get material(): Material {
    return this.shared.instance(this.materialRuntime);
  }

  batchFor(material: Material): DrawableInterface {
    if (this.geometryLease) {
      const share = material === this.shared && !material.decal && !material.pipeline.settings.transparent;
      this.drawable = this.geometryLease.selectBatch(share ? material : undefined);
    }
    return this.drawable;
  }

  color = new Float32Array(4);

  instanceIndex = 0;

  enabled = true;

  castShadows = true;

  private constructor(drawable: DrawableInterface, material: Material) {
    super(ComponentType.Drawable);
    this.drawable = drawable;
    this.shared = material;
    this.color = material.color.slice();
  }

  // A particle batch shares geometry and a material, but each instance has
  // its own transform, color and scene-graph attachment.
  static async prepareBatch(drawable: DrawableInterface, materialId?: number) {
    const material = await materialManager.get(materialId, drawable.type, drawable.vertexProperties);
    if (drawable.resource) await material.bindGeometry(drawable.resource);
    return () => new DrawableComponent(drawable, material);
  }

  static async create(
    drawable: DrawableInterface,
    materialDescriptor?: MaterialDescriptor | number,
  ): Promise<DrawableComponent> {
    const material = await materialManager.get(materialDescriptor, drawable.type, drawable.vertexProperties)

    if (drawable.resource) await material.bindGeometry(drawable.resource);
    return new DrawableComponent(drawable, material);
  }

  hitTest(origin: Vec4, vector: Vec4): { point: Vec4, t: number, drawable: DrawableInterface} | null {
    if (this.enabled && this.renderNode?.invertible) {
      // Transform origin and ray into model space.
      const inverseTransform = this.renderNode.inverseTransform;
      const localVector = vec4.transformMat4(vector, inverseTransform);
      const localOrigin = vec4.transformMat4(origin, inverseTransform);

      const result = this.drawable.hitTest(localOrigin, localVector);

      if (result) {
        // Convert the intersection point into world coordinates.
        const point = vec4.transformMat4(result.point, this.renderNode.getTransform());

        return { point, t: result.t, drawable: this.drawable };
      }
    }

    return null;
  }

  // computeTransform(transform = mat4.identity(), prepend = true): void {
  //   super.computeTransform(transform, prepend);

  //   this.instanceIndex = this.drawable.numInstances;

  //   this.drawable.addInstanceInfo(this.transform, this.color);
  // }
}

export default DrawableComponent;
