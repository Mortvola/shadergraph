import { transformProperties } from '../../Properties/Components';
import { observable, runInAction } from 'mobx';
import {
  type ComponentPropsDescriptor,
  ComponentType, type LightPropsDescriptor,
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
import ReflectionProbeProps, { type ProbeDescriptor } from '../../Renderer/Properties/ReflectionProbeProps';
import CameraProps, { type CameraDescriptor } from '../../Renderer/Properties/CameraProps';
import LightProps from '../../Renderer/Properties/LightProps';
import MeshProps, { type MeshPropsDescriptor } from '../../Renderer/Properties/MeshProps';
import CubeProps, { type CubePropsDescriptor } from '../../Renderer/Properties/CubeProps';
import { PSString } from '../../Renderer/Properties/Property';

export type ComponentMap = Map<string, ComponentPropsDescriptor>

class SceneObject implements SceneObjectInterface {
  id: number

  readonly name: PSString

  @observable
  accessor components: SceneObjectComponents = {}

  node?: SceneNode;

  get isTopLevel(): boolean {
    return this.node?.sceneId === this.node?.scene.root?.sceneId
  }

  get hasOverrides(): boolean {
    for (const t in this.components) {
      if (this.components[t].hasOverrides) {
        return true;
      }
    }

    return false;
  }

  constructor(id: number, name?: string) {
    this.id = id;
    this.name = new PSString(name);
  }

  static fromDescriptor(
    descriptor: SceneObjectDescriptor,
    components: ComponentMap,
  ) {
    const object = new SceneObject(descriptor.id, descriptor.name);

    for (const componentType of descriptor.components) {
      const componentDescriptor = components.get(componentType)

      if (componentDescriptor) {
        object.createComponent(componentType as ComponentType, componentDescriptor)
      }
    }

    return object;
  }

  private createComponent(componentType: ComponentType, descriptor: ComponentPropsDescriptor) {
    if ((componentType === ComponentType.Mesh && this.components.Cube)
      || (componentType === ComponentType.Cube && this.components.Mesh)) {
      throw new Error('Cube and Mesh cannot share a scene object.');
    }
    switch (componentType) {
      case ComponentType.Transform: {
        this.components[componentType] = new TransformProps(descriptor as TransformPropsDescriptor);
        break;
      }

      case ComponentType.ParticleSystem:
        this.components[componentType] = new ParticleSystemProps(descriptor as ParticleSystemPropsDescriptor);
        break;

      case ComponentType.AnimationPlayer:
        this.components[componentType] = new AnimationPlayer(descriptor as PlayerDescriptor);
        break;

      case ComponentType.Mesh:
        this.components[componentType] = new MeshProps(descriptor as MeshPropsDescriptor);
        break;

      case ComponentType.Cube:
        this.components[componentType] = new CubeProps(descriptor as CubePropsDescriptor);
        break;

      case ComponentType.ReflectionProbe:
        this.components[componentType] = new ReflectionProbeProps(descriptor as ProbeDescriptor);
        break;

      case ComponentType.Camera:
        this.components[componentType] = new CameraProps(descriptor as CameraDescriptor);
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
                ? { ...transformProperties.decode(), ...descriptor }
                : descriptor,
              override,
            )
            this.node?.transformChanged(reset ? undefined : descriptor);
            break;
          }

          case ComponentType.AnimationPlayer:
            if (reset) (component as AnimationPlayer).replace(componentDescriptor as PlayerDescriptor);
            else (component as AnimationPlayer).applyModifications(componentDescriptor as PlayerOverrides, override);
            break;

          case ComponentType.Mesh:
            (component as MeshProps).applyModifications(
              componentDescriptor as MeshPropsDescriptor, override, reset, true,
            );
            break;

          case ComponentType.Cube: {
            (component as CubeProps).applyModifications(componentDescriptor as CubePropsDescriptor, override, reset);
            break;
          }

          case ComponentType.ReflectionProbe:
            (component as ReflectionProbeProps).applyModifications(
              componentDescriptor as ProbeDescriptor, override, reset,
            );
            break;

          case ComponentType.Camera:
            (component as CameraProps).applyModifications(componentDescriptor as CameraDescriptor, override, reset);
            break;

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
