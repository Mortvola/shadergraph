import React from 'react';
import { observer } from 'mobx-react-lite';
import ColorPicker from '../../Color/ColorPicker';
import type SceneNode from '../../Scene/Types/SceneNode';
import type { ComponentPropertyValue } from '../../Scene/Types/Types';
import NumberInput from '../NumberInput';
import Property from '../Property';
import { useInspectorField } from './Binding';
import type { InspectorField } from './Metadata';

type Props<O extends object, T extends ComponentPropertyValue> = {
  node: SceneNode;
  owner: O;
  spec: InspectorField<O, T>;
  className?: string;
};

export function useFieldControl<O extends object, T extends ComponentPropertyValue>(
  { node, owner, spec }: Props<O, T>,
) {
  const field = useInspectorField(node, spec, owner);
  const id = React.useId();
  const label = <Property label={spec.label} htmlFor={spec.control === 'color' ? undefined : id}
    sceneNode={node} componentType={spec.componentType} propertyPath={spec.propertyPath}
    property={field} actions={field.actions} />;
  return { field, id, label };
}

export const NumberField = observer(function NumberField<O extends object>(
  props: Props<O, number> & { displayValue?: number },
) {
  const { field, id, label } = useFieldControl(props);
  if (!field.visible) return null;
  const { conversion, precision, tooltip } = props.spec;
  const value = props.displayValue ?? conversion?.toDisplay(field.value) ?? field.value;
  return <div key={field.key} className={props.className}>
    {label}
    <NumberInput id={id} title={tooltip} readOnly={field.readOnly}
      value={precision === undefined ? value : Number(value.toFixed(precision))}
      onFocus={field.isBase ? undefined : field.begin}
      onEditCancel={field.isBase ? undefined : field.cancel}
      onInvalidInput={field.isBase ? undefined : field.cancel}
      onChange={next => {
        const authored = conversion?.fromDisplay(next) ?? next;
        if (field.isBase) field.set(authored, 'typing');
        else {
          if (!field.previewing && !field.begin()) return;
          if (!field.preview(authored)) field.cancel();
        }
      }}
      onEditEnd={field.isBase ? field.finish : field.commit} />
  </div>;
});

export const CheckboxField = observer(function CheckboxField<O extends object>(
  props: Props<O, boolean> & {
    labelFirst?: boolean;
    disabled?: boolean;
    ariaLabel?: string;
    title?: string;
  },
) {
  const { field, id, label } = useFieldControl(props);
  if (!field.visible) return null;
  return <div className={props.className} title={props.title}>
    {props.labelFirst && label}
    <input id={id} aria-label={props.ariaLabel} type="checkbox" title={props.spec.tooltip} checked={field.value}
      disabled={field.readOnly || props.disabled} onChange={event => field.set(event.target.checked)} />
    {!props.labelFirst && label}
  </div>;
});

export const EnumField = observer(function EnumField<O extends object, T extends string>(
  props: Props<O, T> & { spec: { definition: { codec: { options: readonly T[] } } } },
) {
  const { field, id, label } = useFieldControl(props);
  if (!field.visible) return null;
  const { options } = props.spec.definition.codec;
  return <div className={props.className}>
    {label}
    <select id={id} title={props.spec.tooltip} value={field.value} disabled={field.readOnly}
      onChange={event => {
        const option = options.find(item => item === event.target.value);
        if (option !== undefined && option !== field.value) field.set(option);
      }}>
      {options.map(option => <option key={option} value={option}>{option[0].toUpperCase() + option.slice(1)}</option>)}
    </select>
  </div>;
});

export const ColorField = observer(function ColorField<O extends object>(props: Props<O, number[]>) {
  const { field, label } = useFieldControl(props);
  if (!field.visible) return null;
  return <div className={props.className}>
    {label}
    <ColorPicker value={field.value} disabled={field.readOnly}
      onGestureStart={field.begin}
      onChange={value => {
        if (field.previewing) field.preview(value);
        else field.set(value, 'typing');
      }}
      onGestureEnd={cancelled => {
        if (cancelled) field.cancel();
        else if (field.previewing) field.commit();
        else field.finish();
      }}
      onHistoryStep={direction => {
        if (!field.readOnly) void props.node.scene.stepSceneHistory(direction);
      }} />
  </div>;
});

// Project assets are resolved by the caller on each observed
// render. The empty option may carry an explicit default on a prefab placement.
type ChoiceValue = string | number | null | undefined;
export const ChoiceField = observer(function ChoiceField<O extends object, T extends ChoiceValue>(
  props: Props<O, T> & {
    choices: readonly { label: string, value: NoInfer<T> }[];
    empty: { label: string, value: NoInfer<T>, override?: NoInfer<T> };
    displayed?: NoInfer<T>;
    disabled?: boolean;
    ariaLabel?: string;
  },
) {
  const { field, id, label } = useFieldControl(props);
  if (!field.visible) return null;
  const { choices, empty } = props;
  const current = props.displayed === undefined ? field.value : props.displayed;
  const selected = choices.find(choice => choice.value === current);
  return <div className={props.className}>
    {label}
    <select id={id} aria-label={props.ariaLabel} title={props.spec.tooltip} value={selected?.value ?? ''}
      disabled={field.readOnly || props.disabled}
      onChange={event => {
        if (props.disabled) return;
        const value = event.target.value;
        if (!value) {
          field.set(!field.isBase && empty.override !== undefined ? empty.override : empty.value);
          return;
        }
        const choice = choices.find(entry => String(entry.value) === value);
        if (choice) field.set(choice.value);
      }}>
      <option value="">{empty.label}</option>
      {choices.map(choice => <option key={String(choice.value)} value={String(choice.value)}>{choice.label}</option>)}
    </select>
  </div>;
});
