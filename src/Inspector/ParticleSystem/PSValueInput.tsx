import React from 'react';
import { observer } from 'mobx-react-lite';
import CurveEditor, { type CurveHistory } from '../../Color/CurveEditor';
import { PSValueType, type PSValueDescriptor } from '../../Renderer/ParticleSystem/Types';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import type PSValue from '../../Renderer/Properties/PSValue';
import type PSValue2 from '../../Renderer/Properties/PSValue2';
import type SceneNode from '../../Scene/Types/SceneNode';
import { useInspectorField } from '../Fields/Binding';
import type { particleFields } from '../Fields/ParticleFields';
import NumberInput from '../NumberInput';
import Property from '../Property';
import PSValueTypeSelector from './PSValueTypeSelector';

type Pair = [number, number];
type Props = {
  value: PSValue;
  isOverride: boolean;
  readOnly: boolean;
  onEditEnd(): void;
};

type DistributionProps = Omit<Props, 'value'> & {
  history?: CurveHistory;
  onBounds(bounds: Pair): void;
  onRange(range: Pair): void;
};

export const DistributionInput = observer(function DistributionInput({
  value, mode, axis, constantLabel, isOverride, readOnly, onEditEnd, history, onBounds, onRange,
}: DistributionProps & {
  value: PSValue | PSValue2;
  mode: PSValueType;
  axis?: string;
  constantLabel?: string;
}) {
  if (mode === PSValueType.Curve || mode === PSValueType.RandomCurve) {
    return <CurveEditor axis={axis} value={value.curve[0]}
      secondCurve={mode === PSValueType.RandomCurve ? value.curve[1] : undefined}
      isOverride={isOverride} disabled={readOnly} history={history} range={value.curveRange}
      onRangeChange={onRange} onRangeEditEnd={onEditEnd} />;
  }
  const bound = (index: 0 | 1) => (
    <NumberInput value={value.value[index]} readOnly={readOnly}
      ariaLabel={mode === PSValueType.Constant ? constantLabel ?? 'Constant'
        : [axis, index === 0 ? 'First bound' : 'Second bound'].filter(Boolean).join(' ')}
      onChange={next => {
        const pair: Pair = [...value.value];
        pair[index] = next;
        onBounds(pair);
      }}
      onEditEnd={onEditEnd} onEditCancel={history?.cancel} onInvalidInput={history?.cancel} />
  );
  return <>{bound(0)}{mode === PSValueType.Random && bound(1)}</>;
});

const ValueInput = observer(function ValueInput({ value, onType, ...props }: DistributionProps & {
  value: PSValue;
  onType(type: PSValueType): void;
}) {
  return (
    <div style={{ display: 'flex', columnGap: '0.25rem' }}>
      <DistributionInput {...props} value={value} mode={value.valueType} />
      <PSValueTypeSelector value={value.valueType} onChange={onType} disabled={props.readOnly} />
    </div>
  );
});

export const ScalarField = observer(function ScalarField({ node, owner, spec }: {
  node: SceneNode;
  owner: ParticleSystemProps;
  spec: typeof particleFields.lifetime;
}) {
  const field = useInspectorField(node, spec, owner);
  const preview = (changes: Partial<PSValueDescriptor>) => {
    if (!field.previewing && !field.begin()) return;
    if (!field.preview({ ...field.value, ...changes })) field.cancel();
  };
  return (
    <Property key={field.key} label={spec.label} property={field} actions={field.actions}
      sceneNode={node} componentType={spec.componentType} propertyPath={spec.propertyPath}>
      <ValueInput value={spec.source(owner)} isOverride={!field.isBase} readOnly={field.readOnly}
        onType={type => field.set({ ...field.value, type })}
        onBounds={value => preview({ value })} onRange={curveRange => preview({ curveRange })}
        history={field} onEditEnd={field.commit} />
    </Property>
  );
});

// The emissions editor owns the entire list, including each count distribution.
export function BurstCount(props: Props) {
  const { value, isOverride: override } = props;
  return <ValueInput {...props}
    onType={type => { value.valueType = { value: type, override }; }}
    onBounds={pair => { value.value = { value: pair, override }; }}
    onRange={range => { value.curveRange = { value: range, override }; }} />;
}
