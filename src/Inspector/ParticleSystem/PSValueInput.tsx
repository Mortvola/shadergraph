import React from 'react';
import { observer } from 'mobx-react-lite';
import CurveEditor, { type CurveHistory } from '../../Color/CurveEditor';
import { PSValueType, type PSValueDescriptor } from '../../Renderer/ParticleSystem/Types';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import type PSValue from '../../Renderer/Properties/PSValue';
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

const ValueInput = observer(function ValueInput({
  value, isOverride, readOnly, onEditEnd, history, onType, onBounds, onRange,
}: Props & {
  history?: CurveHistory;
  onType(type: PSValueType): void;
  onBounds(bounds: Pair): void;
  onRange(range: Pair): void;
}) {
  const mode = value.valueType;
  const bound = (index: 0 | 1) => (
    <NumberInput value={value.value[index]} readOnly={readOnly}
      ariaLabel={mode === PSValueType.Constant ? 'Constant' : index === 0 ? 'First bound' : 'Second bound'}
      onChange={next => {
        const pair: Pair = [...value.value];
        pair[index] = next;
        onBounds(pair);
      }}
      onEditEnd={onEditEnd} onEditCancel={history?.cancel} onInvalidInput={history?.cancel} />
  );
  return (
    <div style={{ display: 'flex', columnGap: '0.25rem' }}>
      {mode === PSValueType.Curve || mode === PSValueType.RandomCurve ? (
        <CurveEditor value={value.curve[0]} secondCurve={mode === PSValueType.RandomCurve ? value.curve[1] : undefined}
          isOverride={isOverride} disabled={readOnly} history={history} range={value.curveRange}
          onRangeChange={onRange} onRangeEditEnd={onEditEnd} />
      ) : (
        <>{bound(0)}{mode === PSValueType.Random && bound(1)}</>
      )}
      <PSValueTypeSelector value={mode} onChange={onType} disabled={readOnly} />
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
