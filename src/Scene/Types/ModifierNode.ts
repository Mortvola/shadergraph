import { observable } from 'mobx'
import {
  type ModificationEntry,
  type TreeModifierDescriptor,
} from './Types'

type PathId = number

class ModifierNode {
  id: number

  sceneId: number

  rootNodeId: number

  rootSceneId: number

  @observable
  accessor modifications: Map<PathId, ModificationEntry> = new Map()

  constructor(descriptor: TreeModifierDescriptor) {
    this.id = descriptor.id
    this.sceneId = descriptor.sceneId
    this.rootNodeId = descriptor.rootNodeId
    this.rootSceneId = descriptor.rootSceneId

    for (const mod of descriptor.modifications) {
      this.modifications.set(mod.pathId, mod)
    }
  }

  getModificationEntry(pathId: number) {
    const existing = this.modifications.get(pathId);
    if (existing) return existing;
    this.modifications.set(pathId, { pathId, sceneObject: {}, addedNodes: [] });
    // MobX wraps the inserted record. A first write must update the stored copy.
    return this.modifications.get(pathId)!;
  }

  addAddedNode(pathId: number, addedNodeId: number) {
    const mods = this.getModificationEntry(pathId)

    if (mods) {
      mods.addedNodes = [
        ...mods.addedNodes,
        addedNodeId,
      ]
      // const index = mods.addedNodes.findIndex((n) => n === addedNodeId)

      // if (index !== -1) {
      //   mods.addedNodes = [
      //     ...mods.addedNodes.slice(0, index),
      //     ...mods.addedNodes.slice(index + 1),
      //   ]
      // }
    }
  }

  removeAddedNode(pathId: number, addedNodeId: number) {
    const mods = this.getModificationEntry(pathId)

    if (mods) {
      const index = mods.addedNodes.findIndex((n) => n === addedNodeId)

      if (index !== -1) {
        mods.addedNodes = [
          ...mods.addedNodes.slice(0, index),
          ...mods.addedNodes.slice(index + 1),
        ]
      }
    }
  }
}

export const isModifierNode = (r: unknown): r is ModifierNode => (
  (r as ModifierNode)?.rootNodeId !== undefined
)

export default ModifierNode
