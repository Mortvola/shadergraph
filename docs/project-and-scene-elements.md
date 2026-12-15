# Project and scene elements

The **Project** panel organizes saved scenes, prefabs, and assets in folders. The **Scene** panel shows the hierarchy of objects and prefab instances in the active scene. A project entry tells you where to find a resource. A scene node tells you where an object or instance sits in a scene.

## Project entries

A project has a root folder. Each entry in the Project panel is backed by a folder item with its own ID, name, type, and parent folder ID. An entry that refers to a resource also has an `itemId` identifying that resource. For a scene or prefab entry, `itemId` is a scene ID. For a texture entry, it is a texture ID. Moving an entry between project folders changes its folder parent. The object hierarchy inside a scene uses its own parent relationships.

| Project entry | Stored type | Meaning |
| --- | --- | --- |
| Folder | `folder` | Contains project entries, including other folders. The folder item itself supplies the folder identity. |
| Scene | `scene` | Points to a scene record. Open it to edit the hierarchy rooted at that scene's `rootNodeId`. |
| Prefab | `tree-node` | Points to the scene record that holds a reusable hierarchy. Drag it into a scene to place an instance under a scene node. |
| Animation clip | `animation-clip` | Stores keyframes and playback settings shared by Animation Players. See [Managing clips](animation-system.md#managing-clips). |
| Shader | `shader` | Holds an editable shader graph descriptor used by materials. |
| Material | `material` | Points to a shader and supplies values for its properties, which can include texture references. |
| Model | `model` | Holds imported geometry, such as an FBX model. A component can reference a model, for example when a particle renderer uses a mesh. |
| Texture | `texture` | Holds an imported image and texture settings. Materials and their shaders can use it as a texture input. |

The current server folder-item enum contains the types above. The client also declares `object`, `object2D`, and `particle` project entry types. Those values are absent from the server enum and the current Project toolbar offers no creation action for them. The Scene toolbar does create scene objects, particle systems, and lights within an open scene.

Project entries are represented by [client project types](../src/Project/Types/types.ts) and the [server folder-item model](../../game-server/app/Models/FolderItem.ts).

## Scene hierarchy

A scene record has a name and a root node ID. Its tree can contain two kinds of stored nodes.

| Stored node | What it represents |
| --- | --- |
| Ordinary scene node | Points to a scene object through `sceneObjectId`. The node stores its position in the hierarchy. The scene object supplies its name and components. |
| Modifier node | References another scene through `rootSceneId`. It anchors a prefab instance in the containing scene. The editor expands the referenced scene's root and descendants at that position. |

New scene objects receive a Transform component for position, rotation, and scale. The Scene toolbar also offers particle systems and lights. These are ordinary scene objects with an additional Particle System or Light component. A component can refer to project assets without giving those assets a position in the scene hierarchy.

An ordinary child uses its `parentNodeId` within its owning scene. A child attached to an inherited node inside a prefab instance uses an attachment record. The child belongs to the containing scene, and the instance's modification entry lists it in `addedNodes` for the target path. In the editor, both kinds of child appear under their visible parent.

The API shapes for ordinary nodes, modifier nodes, and modifications are defined in [scene types](../src/Scene/Types/Types.ts). The stored node fields are defined in the [server tree-node model](../../game-server/app/Models/TreeNode.ts).

### Scene tree icons

| Icon or indicator | Meaning |
| --- | --- |
| White cube with dark edges | A regular node owned by the scene currently being edited. |
| White cube with blue edges | A node inherited from a referenced prefab. |
| Solid blue cube | The root of a prefab instance. |
| Plus sign beside a cube | A node owned by the current scene and attached under an inherited prefab node. The cube still indicates whether the added node is a prefab instance root. |
| Right-pointing chevron | Opens the referenced prefab hierarchy for editing. It appears on prefab instance roots. |
| Blue strip at the left edge of a row | The row belongs to the current scene and has local overrides. |

The icon and indicator rules are defined in [SceneItem.tsx](../src/Scene/SceneItem.tsx) and [SceneItem.module.scss](../src/Scene/SceneItem.module.scss).

## Prefab definitions, instances, and overrides

A prefab definition is a reusable scene hierarchy. When you drag a scene node into a project folder to create a prefab, the server extracts the selected hierarchy into a new scene, adds a `tree-node` entry for that definition, and places a modifier node at the original location. Dragging the project entry into another scene creates another modifier node that references the same definition.

Each instance can carry its own modifications. A modification is associated with the modifier node and a `pathId` that identifies a target within that instance. It can store a name or component override, added children, or both. The editor combines the referenced scene with those modifications when it expands the instance. Prefabs can also include instances of other prefabs, so an inherited object can be reached through more than one modifier.

An instance edit changes the local override. Applying the override to the base saves the selected value to the shared definition and clears that override from the instance. Other instances can inherit the new base value, while their own overrides continue to take precedence.

The [server tree utilities](../../game-server/app/Models/TreeUtils.ts) define prefab extraction and placement. The [editor scene implementation](../src/Scene/Types/Scene.ts) expands instances and applies overrides.

## Example

Consider a project folder containing a **Hangar** scene, a **Warning Beacon** prefab, and a **Beacon Glow** material. In the Hangar scene, two nodes can instantiate Warning Beacon from the same project entry. Each instance inherits the beacon hierarchy. One can override its rotation and attach an extra child while the other keeps the definition’s defaults. Beacon Glow remains a project asset that a component can reference.

| To change | Edit |
| --- | --- |
| Which folder displays Warning Beacon | The prefab entry in the Project panel |
| Where one beacon sits in Hangar | That instance's Transform in the Scene panel |
| The default beacon hierarchy and properties | The prefab definition |
| The shared look supplied by Beacon Glow | The material asset |
