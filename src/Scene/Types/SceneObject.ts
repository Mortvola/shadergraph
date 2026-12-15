import { observable, runInAction } from 'mobx';
import {
  type ComponentPropsDescriptor,
  ComponentType, type LightPropsDescriptor,
  type SceneObjectComponent,
} from '../../Renderer/Types';
import {
  type SceneObjectInterface, type SceneObjectDescriptor,
  type TransformPropsDescriptor,
  type SceneObjectModifications,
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

        // Fix any scale values that are zero.
        for (let i = 0; i < props.scale.get().length; i += 1) {
          if (props.scale.get()[i] === 0) {
            props.scale.get()[i] = 1;
          }
        }

        props.onChange = () => {
          console.log('transform changed')
          this.transformChanged()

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
        const propsDescriptor = descriptor as LightPropsDescriptor;

        const props = new LightProps(propsDescriptor);
        props.onChange = () => {
          if (this.isTopLevel) {
            void this.saveComponent(componentType, props);
          } else {
            void this.onChange();
          }
        };

        this.components[componentType] = props

        break;
      }
    }
  }

  applyModifications(modifications: SceneObjectModifications, override = false) {
    for (const key in modifications) {
      if (key === 'name') {
        if (modifications.name !== undefined) {
          this.name.applyModifications(modifications.name as string, override)
        }
      } else {
        const componentDescriptor = modifications[key] as ComponentPropsDescriptor

        this.updateComponent(key as ComponentType, componentDescriptor, override)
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

  transformChanged = () => {
    this.node?.transformChanged()

    this.onChange();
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
