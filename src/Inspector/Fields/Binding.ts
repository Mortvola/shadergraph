import { useLayoutEffect, useMemo } from 'react';
import type SceneNode from '../../Scene/Types/SceneNode';
import type { ComponentPropertyValue, PropertyEdit } from '../../Scene/Types/Types';
import type { InspectorField } from './Metadata';

// Nested placements can share a source node ID. Give each binding a
// distinct key so stateful inputs reset when their editing target changes.
let nextBindingId = 0;

export function bindInspectorField<Owner extends object, T extends ComponentPropertyValue>(
  node: SceneNode, spec: InspectorField<Owner, T>, owner: NoInfer<Owner>,
) {
  const { componentType, propertyPath, definition } = spec;
  const target = spec.target(owner, node);
  const { scene, sceneObject } = node;
  const base = () => sceneObject.isTopLevel && !node.modifierNode;
  const modifier = () => node.getTopLevelModifierNode()?.modifierNode;
  const visible = () => spec.visible?.(owner) ?? true;
  let disposed = false;
  const readOnly = () => disposed || scene.sceneHistoryPending || sceneObject.components[componentType] !== owner
    || !scene.isOpenPlacement(node) || !visible() || spec.enabled?.(owner) === false
    || (!base() && (!definition.overridable || !modifier()));

  function overridden() {
    if (base() || !definition.overridable) return false;
    if (target.field.override !== undefined) return target.field.override;
    // Some adapters (Light) store membership only on the placement.
    const placement = modifier();
    if (!placement) return false;
    let value: unknown = placement.modifications.get(node.getPathId(placement))?.sceneObject[componentType];
    for (const key of definition.path) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return false;
      value = (value as Record<string, unknown>)[key];
    }
    return true;
  }

  let edit: PropertyEdit<T> | undefined;
  function cancel() {
    edit?.cancel();
    edit = undefined;
  }
  function finish() {
    scene.finishComponentPropertyEdit(target.field);
  }
  function dispose() {
    disposed = true;
    cancel();
    finish();
  }

  return {
    spec,
    key: ++nextBindingId,
    get previewing() { return edit !== undefined; },
    get value() { return target.field.get(); },
    get visible() { return visible(); },
    get readOnly() { return readOnly(); },
    get override() { return overridden(); },
    get pendingOverride() { return !base() && definition.overridable && scene.hasPendingOverride(target.field); },
    get isBase() { return base(); },
    actions() {
      if (readOnly() || !overridden()) return [];
      return scene.getApplyTargets(node, componentType, propertyPath).map(({ label, action }) => ({
        label, action() { if (!readOnly() && overridden()) action(); },
      }));
    },
    set(value: T, grouping: 'typing' | 'gesture' | 'discrete' = 'discrete') {
      if (readOnly()) return;
      cancel();
      scene.setComponentProperty(node, { ...target, grouping }, value);
    },
    finish,
    begin(onEnd?: (committed: boolean) => void) {
      if (readOnly()) return false;
      cancel();
      // A scene command can end the session before the focused control blurs.
      edit = scene.beginPropertyEdit(node, target, 'live', onEnd && (committed => {
        edit = undefined;
        onEnd(committed);
      }));
      return !!edit;
    },
    // Validate a local input draft without changing the live component.
    stage(value: T) {
      if (readOnly()) return false;
      edit ??= scene.beginPropertyEdit(node, target, 'deferred');
      if (edit?.preview(value)) return true;
      cancel();
      return false;
    },
    invalidate() { edit?.invalidate(); },
    preview(value: T) { return !readOnly() && !!edit?.preview(value); },
    // Begin before the first silent mutation. Report each applied preview
    // immediately so cancellation and failed saves can restore the original.
    previewApplied() {
      if (readOnly()) cancel();
      return !!edit?.previewApplied();
    },
    commit() {
      if (readOnly()) cancel();
      else edit?.commit();
      edit = undefined;
    },
    cancel,
    dispose,
    mount() {
      // React can replay layout effects without recreating the memoized binding.
      disposed = false;
      return dispose;
    },
  };
}

export function useInspectorField<Owner extends object, T extends ComponentPropertyValue>(
  node: SceneNode, spec: InspectorField<Owner, T>, owner: NoInfer<Owner>,
) {
  const binding = useMemo(() => bindInspectorField(node, spec, owner), [node, spec, owner]);
  useLayoutEffect(binding.mount, [binding]);
  return binding;
}
