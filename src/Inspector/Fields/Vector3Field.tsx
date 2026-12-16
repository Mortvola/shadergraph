import React from 'react';
import { observer } from 'mobx-react-lite';
import type SceneNode from '../../Scene/Types/SceneNode';
import NumberInput from '../NumberInput';
import Property from '../Property';
import { useInspectorField } from './Binding';
import type { InspectorField } from './Metadata';

type Axis = 0 | 1 | 2;
type Vector3Spec<O> = InspectorField<O, number[]> & {
  previewPrecision?: number;
  setAxis(node: SceneNode, axis: Axis, value: number): void;
  finishAxis(node: SceneNode, axis: Axis): void;
};

// Animation controls already use display units, including degrees.
type Preview = {
  values: readonly number[];
  readOnly?: boolean;
  beginEdit(): void;
  edit(axis: Axis, displayed: number): void;
  endEdit(): void;
};

type Props<O extends object> = {
  node: SceneNode;
  owner: O;
  spec: Vector3Spec<O>;
  className?: string;
  preview?: Preview;
  children?: React.ReactNode;
};

export const Vector3Field = observer(function Vector3Field<O extends object>({
  node, owner, spec, className, preview, children,
}: Props<O>) {
  const field = useInspectorField(node, spec, owner);
  const active = React.useRef<() => void>();
  const finish = React.useCallback(() => {
    const end = active.current;
    active.current = undefined;
    end?.();
  }, []);
  const mode = !preview ? 'authored' : preview.readOnly ? 'playback' : 'preview';
  // Nested placements can share a node ID. Reset focus and the input's
  // uncommitted text only when the binding or editing mode changes.
  const scope = React.useMemo(() => crypto.randomUUID(), [field, mode]);
  React.useLayoutEffect(() => finish, [field, mode, finish]);

  if (!field.visible) return null;
  const { conversion } = spec;
  const precision = preview ? spec.previewPrecision : spec.precision;
  const readOnly = preview ? preview.readOnly : field.readOnly;
  const title = preview
    ? (readOnly ? 'Scene playback' : 'Animation preview. Edits affect the clip only.')
    : spec.tooltip;
  const values = preview ? preview.values : field.value;

  return (
    <Property key={scope} label={spec.label} property={field} sceneNode={node} componentType={spec.componentType}
      propertyPath={spec.propertyPath} actions={field.actions}>
      <div className={className} data-preview={!!preview || undefined}>
        {([0, 1, 2] as const).map(axis => {
          const value = !preview && conversion ? conversion.toDisplay(values[axis]) : values[axis];
          return <NumberInput key={axis} ariaLabel={spec.label + ' ' + 'XYZ'[axis]} title={title} readOnly={readOnly}
            value={precision === undefined ? value : Number(value.toFixed(precision))}
            onFocus={() => {
              if (readOnly) return;
              active.current = preview ? preview.endEdit : () => spec.finishAxis(node, axis);
              preview?.beginEdit();
            }}
            onChange={next => {
              if (preview) {
                if (!preview.readOnly) preview.edit(axis, next);
              } else if (!field.readOnly) {
                spec.setAxis(node, axis, conversion ? conversion.fromDisplay(next) : next);
              }
            }}
            onEditEnd={finish} />;
        })}
        {children}
      </div>
    </Property>
  );
});
