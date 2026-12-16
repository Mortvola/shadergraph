import { observable, runInAction } from 'mobx';
import {
  type ComponentPropsDescriptor,
  ComponentType, type LightPropsDescriptor,
  type SceneObjectComponent,
} from '../../Renderer/Types';
import {
  type SceneObjectInterface, type SceneObjectDescriptor,
  type TransformPropsDescriptor,
  type SceneObjectComponents,
} from './Types';
import AnimationPlayer, { type PlayerDescriptor, type PlayerOverrides } from '../../Animation/AnimationPlayer';
import TransformProps from '../../Renderer/Properties/TransformProps';
import type SceneNode from './SceneNode';
import ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import { type ParticleSystemPropsDescriptor } from '../../Renderer/ParticleSystem/Types';
import LightProps from '../../Renderer/Properties/LightProps';
import CubeProps, { type CubePropsDescriptor } from '../../Renderer/Properties/CubeProps';
import { PSString } from '../../Renderer/Properties/Property';

export type ComponentMap = Map<string, ComponentPropsDescriptor>

// Until all particle fields have schema defaults, materialize the legacy
// defaults once, only when a sparse field actually needs to be restored.
let particleDefaults: ParticleSystemPropsDescriptor | undefined;

export function legacyDefault(type: ComponentType, path: string): unknown {
  if (type === ComponentType.Transform) {
    if (path === 'enabled') return true;
    return path === 'scale' ? [1, 1, 1] : [0, 0, 0];
  }
  if (type === ComponentType.Cube && path === 'castShadows') return true;
  if (type === ComponentType.ParticleSystem) {
    particleDefaults ??= new ParticleSystemProps().toDescriptor(false);
    let value: unknown = particleDefaults;
    for (const key of path.split('.')) {
      if (!value || typeof value !== 'object') return undefined;
      value = (value as Record<string, unknown>)[key];
    }
    return value;
  }
}

class SceneObject implements SceneObjectInterface {
  id: number

  name = new PSString()

  @observable
  accessor components: SceneObjectComponents = {}

  node?: SceneNode;

  get isTopLevel(): boolean {
    return this.node?.sceneId === this.node?.scene.root?.sceneId
  }

  autosave = true;

  get hasOverrides(): boolean {
    for (const t in this.components) {
      if (this.components[t].hasOverrides) {
        return true;
      }
    }

    return false;
  }

  constructor(id: number) {
    this.id = id
  }

  static fromDescriptor(
    descriptor: SceneObjectDescriptor,
    components: ComponentMap,
  ) {
    const object = new SceneObject(descriptor.id);
    object.autosave = false;

    object.name = new PSString(
      descriptor.name,
      object.onChange,
    )

    for (const componentType of descriptor.components) {
      const componentDescriptor = components.get(componentType)

      if (componentDescriptor) {
        object.createComponent(componentType as ComponentType, componentDescriptor)
      }
    }

    object.autosave = true;

    return object;
  }

  private createComponent(componentType: ComponentType, descriptor: ComponentPropsDescriptor) {
    switch (componentType) {
      case ComponentType.Transform: {
        const props = new TransformProps(
          descriptor as TransformPropsDescriptor,
        );

        props.onChange = () => {
          this.node?.transformChanged()
          this.saveComponent(componentType, props)
        }

        this.components[componentType] = props

        break
      }

      case ComponentType.ParticleSystem: {
        const propsDescriptor = descriptor as ParticleSystemPropsDescriptor;

        const props = new ParticleSystemProps(propsDescriptor);

        props.onChange = () => { this.saveComponent(componentType, props) };

        this.components[componentType] = props

        break;
      }

      case ComponentType.AnimationPlayer:
        this.components[componentType] = new AnimationPlayer(descriptor as PlayerDescriptor);
        break;

      case ComponentType.Cube:
        this.components[componentType] = new CubeProps(descriptor as CubePropsDescriptor);
        break;

      case ComponentType.Light: {
        this.components[componentType] = new LightProps(descriptor as LightPropsDescriptor);
        break;
      }
    }
  }

  updateComponent(
    componentType: ComponentType,
    componentDescriptor: ComponentPropsDescriptor | string,
    override: boolean,
    reset = false,
  ) {
    if (componentType === ComponentType.Self) {
      this.name.applyModifications(componentDescriptor as string, override)
    } else {
      const component = this.components[componentType]

      if (!component && reset) {
        runInAction(() => { this.createComponent(componentType, componentDescriptor as ComponentPropsDescriptor); });
      } else if (component) {
        switch (componentType) {
          case ComponentType.Transform: {
            const descriptor = componentDescriptor as TransformPropsDescriptor;
            (component as TransformProps).applyModifications(
              reset
                ? { enabled: true, translate: [0, 0, 0], rotate: [0, 0, 0], scale: [1, 1, 1], ...descriptor }
                : descriptor,
              override,
            )
            this.node?.transformChanged();
            break;
          }

          case ComponentType.AnimationPlayer:
            if (reset) (component as AnimationPlayer).replace(componentDescriptor as PlayerDescriptor);
            else (component as AnimationPlayer).applyModifications(componentDescriptor as PlayerOverrides, override);
            break;

          case ComponentType.Cube: {
            const { castShadows, materialId } = componentDescriptor as CubePropsDescriptor;
            if (reset || Object.hasOwn(componentDescriptor as CubePropsDescriptor, 'materialId')) {
              (component as CubeProps).materialId.replace(materialId, override);
            }
            (component as CubeProps).castShadows.applyModifications(
              castShadows ?? (reset ? true : undefined), override,
            );
            this.node?.syncRenderComponent(componentType);
            break;
          }

          case ComponentType.Light: {
            (component as LightProps).applyModifications(componentDescriptor as LightPropsDescriptor, reset);
            break;
          }

          case ComponentType.ParticleSystem: {
            (component as ParticleSystemProps).applyModifications(
              componentDescriptor as ParticleSystemPropsDescriptor,
              override,
              reset,
            )
            break;
          }
        }
      }
    }
  }

  onChange = async () => {
    if (!this.autosave || !this.node) {
      return;
    }

    if (this.isTopLevel) {
      await this.node.scene.updateObjectComponent(this.id, ComponentType.Self, this.toDescriptor(false));
    } else {
      await this.node.scene.saveOverride(this.node, ComponentType.Self, this.name.toDescriptor(true));
    }
  }

  async saveComponent(componentType: ComponentType, component: SceneObjectComponent) {
    if (!this.autosave || !this.node) {
      return;
    }

    if (this.isTopLevel) {
      const descriptor = component.toDescriptor(false);
      if (descriptor) {
        await this.node.scene.updateObjectComponent(this.id, componentType, descriptor);
      }
    } else {
      await this.node.scene.saveOverride(this.node, componentType, component.toDescriptor(true));
    }
  }

  removeComponent(componentType: ComponentType) {
    runInAction(() => { delete this.components[componentType]; });
  }

  isPrefabInstanceRoot(): boolean {
    return this.node?.modifierNode !== undefined
  }

  toDescriptor(overridesOnly: boolean): SceneObjectDescriptor | { name?: string } {
    if (overridesOnly) {
      return {
        name: this.name.toDescriptor(overridesOnly),
      }
    }

    const descriptor = {
      id: this.id,
      name: this.name.toDescriptor(overridesOnly),
      components: Object.keys(this.components),
    }

    return descriptor;
  }
}

export default SceneObject;
