import React from 'react';
import { action, observable } from 'mobx';
import { observer } from 'mobx-react-lite';
import { meshShapeTypes, type MeshShape } from '../Properties/Mesh';
import { ComponentType } from '../Renderer/Types';
import Property from './Property';
import { meshEditError, type MeshNumberField } from '../Properties/Editing';
import { ProjectItemType } from '../Project/Types/types';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { useStores } from '../State/store';
import { meshFields } from './Fields/ComponentFields';
import { CheckboxField, ChoiceField, useFieldControl } from './Fields/Controls';
import Section from './SweepSection';
import OutlineEditor from './OutlineEditor';
import LatheProfile from './LatheProfile';
import NumberInput from './NumberInput';
import styles from './Inspector.module.scss';

type Props = { owner: MeshProps; node: SceneNode };

const MeshNumber = observer(function MeshNumber({ owner, node, name, disabled }: Props & {
  name: MeshNumberField; disabled?: boolean;
}) {
  const spec = meshFields[name];
  const { field, id, label } = useFieldControl({ owner, node, spec });
  const [error, setError] = React.useState<{ key: number; reason: string }>();
  const reject = (reason: string) => {
    field.invalidate();
    setError({ key: field.key, reason });
  };
  return <>
    <div className={styles.meshRow} key={field.key}>
      {label}
      <NumberInput id={id} value={field.value} readOnly={field.readOnly}
        disabled={(disabled && !field.previewing)
          || (name === 'bevelSegments' && owner.geometry.bevelRadius.get() === 0)}
        onFocus={field.begin}
        onInvalidInput={() => reject('Enter a finite number.')}
        onChange={value => {
          if (!field.previewing && !field.begin()) return;
          if (field.preview(value)) setError(undefined);
          else reject(meshEditError(owner, name, value) ?? 'Cannot edit this value.');
        }}
        onEditCancel={field.cancel}
        onEditEnd={() => {
          field.commit();
          setError(undefined);
        }} />
    </div>
    {error?.key === field.key && <small role="alert">{error.reason}</small>}
  </>;
});

const BoxFields = observer(function BoxFields({ owner, node }: Props) {
  const geometry = owner.geometry.settings;
  const live = owner.runtime.geometry;
  if (geometry.type !== 'box' || live.type !== 'box') return null;
  const effective = live.bevelRadius;
  const limiting = (['width', 'height', 'depth'] as const).filter(axis => geometry[axis] / 2 === effective);
  return <>
    <MeshNumber owner={owner} node={node} name="width" />
    <MeshNumber owner={owner} node={node} name="height" />
    <MeshNumber owner={owner} node={node} name="depth" />
    <MeshNumber owner={owner} node={node} name="bevelRadius" />
    {!owner.geometryError && geometry.bevelRadius > effective &&
      <small role="status">Effective radius: {effective}. Limited by {limiting.join(', ')}.</small>}
    <MeshNumber owner={owner} node={node} name="bevelSegments" />
  </>;
});

const CylinderFields = observer(function CylinderFields({ owner, node }: Props) {
  const row = { owner, node, className: styles.meshRow };
  const geometry = owner.geometry.settings;
  const live = owner.runtime.geometry;
  if (geometry.type !== 'cylinder' || live.type !== 'cylinder') return null;
  const ends = Number(geometry.capTop) + Number(geometry.capBottom);
  const effective = live.bevelRadius;
  // A resize with the rims inactive can leave a requested bevel too small
  // to restore. Keep its controls available for repair in that case.
  const capError = geometry.bevelRadius > 0 && !owner.geometryError
    ? meshEditError(owner, 'capTop', !geometry.capTop)
      ?? meshEditError(owner, 'capBottom', !geometry.capBottom)
    : undefined;
  const inactive = !ends && !capError;
  const limiting = [];
  if (effective === geometry.radius) limiting.push('radius');
  if (ends && effective === geometry.height / ends) limiting.push('height');
  return <>
    <MeshNumber owner={owner} node={node} name="radius" />
    <MeshNumber owner={owner} node={node} name="height" />
    <MeshNumber owner={owner} node={node} name="radialSegments" />
    <CheckboxField {...row} labelFirst spec={meshFields.capTop} />
    <CheckboxField {...row} labelFirst spec={meshFields.capBottom} />
    <MeshNumber owner={owner} node={node} name="bevelRadius" disabled={inactive} />
    {capError && <small role="alert">Adjust the bevel before changing caps. {capError}</small>}
    {inactive && <small role="status">Enable a cap to bevel its rim.</small>}
    {!!ends && !owner.geometryError && geometry.bevelRadius > effective &&
      <small role="status">Effective radius: {effective}. Limited by {limiting.join(', ')}.</small>}
    <MeshNumber owner={owner} node={node} name="bevelSegments" disabled={inactive} />
  </>;
});

const ConeFields = observer(function ConeFields({ owner, node }: Props) {
  const row = { owner, node, className: styles.meshRow };
  const { topRadius, bottomRadius } = owner.geometry;
  return <>
    <MeshNumber owner={owner} node={node} name="topRadius" />
    <MeshNumber owner={owner} node={node} name="bottomRadius" />
    <MeshNumber owner={owner} node={node} name="height" />
    <MeshNumber owner={owner} node={node} name="radialSegments" />
    <CheckboxField {...row} labelFirst spec={meshFields.capTop} disabled={topRadius.get() === 0} />
    <CheckboxField {...row} labelFirst spec={meshFields.capBottom} disabled={bottomRadius.get() === 0} />
    {(topRadius.get() === 0 || bottomRadius.get() === 0) &&
      <small role="status">A zero radius makes a tip. Set both radii above zero for a frustum.</small>}
  </>;
});

function SphereFields({ owner, node }: Props) {
  return <>
    <MeshNumber owner={owner} node={node} name="radius" />
    <MeshNumber owner={owner} node={node} name="radialSegments" />
    <MeshNumber owner={owner} node={node} name="verticalSegments" />
  </>;
}

const CapsuleFields = observer(function CapsuleFields({ owner, node }: Props) {
  const geometry = owner.geometry.settings;
  const live = owner.runtime.geometry;
  if (geometry.type !== 'capsule' || live.type !== 'capsule') return null;
  return <>
    <MeshNumber owner={owner} node={node} name="radius" />
    <MeshNumber owner={owner} node={node} name="height" />
    <small>Height includes both ends.</small>
    {!owner.geometryError && geometry.height < live.height &&
      <small role="status">Effective height: {live.height}. Limited by diameter.</small>}
    <MeshNumber owner={owner} node={node} name="radialSegments" />
    <MeshNumber owner={owner} node={node} name="hemisphereSegments" />
  </>;
});

const LatheFields = observer(function LatheFields({ owner, node }: Props) {
  const geometry = owner.geometry.settings;
  if (geometry.type !== 'lathe') return null;
  const row = { owner, node, className: styles.meshRow };
  const { profile, capBottom, capTop } = geometry;
  const bottomTip = profile[0].radius === 0;
  const topTip = profile[profile.length - 1].radius === 0;
  const topError = !capTop && !topTip && meshEditError(owner, 'capTop', true);
  const bottomError = !capBottom && !bottomTip && meshEditError(owner, 'capBottom', true);
  return <>
    <LatheProfile owner={owner} node={node} />
    <MeshNumber owner={owner} node={node} name="radialSegments" />
    <CheckboxField {...row} labelFirst spec={meshFields.capTop} disabled={topTip || !!topError} />
    {topError && <small role="status">Top cap unavailable. {topError}</small>}
    <CheckboxField {...row} labelFirst spec={meshFields.capBottom} disabled={bottomTip || !!bottomError} />
    {bottomError && <small role="status">Bottom cap unavailable. {bottomError}</small>}
    {(topTip || bottomTip) && <small role="status">Caps have no effect at zero radius.</small>}
  </>;
});

const OutlineFields = observer(function OutlineFields({ owner, node }: Props) {
  const row = { owner, node, className: styles.meshRow };
  const { field, label, id } = useFieldControl({ ...row, spec: meshFields.outline });
  const { width, depth, tolerance, capTop, capBottom } = owner.geometry;
  // Pin the drag origin until the edit ends. A commit can reuse the last
  // live preview, so releasing the pin must itself update the editor.
  const original = React.useMemo(() => observable.box<typeof field.value | undefined>(undefined, { deep: false }),
    [field]);
  const outline = original.get() ?? field.value;
  const w = width.get(), d = depth.get(), chord = tolerance.get();
  const definition = React.useMemo(() => ({ outline, width: w, depth: d, tolerance: chord }), [outline, w, d, chord]);
  const [expanded, setExpanded] = React.useState(true);
  const sweep = owner.geometry.type.get() === 'sweep';
  const capError = !sweep && owner.geometry.bevelRadius.get() > 0
    ? meshEditError(owner, 'capTop', !capTop.get()) ?? meshEditError(owner, 'capBottom', !capBottom.get())
    : undefined;
  const inactive = !capTop.get() && !capBottom.get() && !capError;
  return <>
    <MeshNumber {...row} name="width" />
    <MeshNumber {...row} name="depth" />
    <MeshNumber {...row} name="height" />
    <MeshNumber {...row} name="tolerance" />
    <details>
      <summary>Texture mapping</summary>
      <small>Angles rotate the grain. Scale sets repeats and offsets shift the pattern in UV units.</small>
      <MeshNumber {...row} name="capRotation" />
      <MeshNumber {...row} name="capScaleU" />
      <MeshNumber {...row} name="capScaleV" />
      <MeshNumber {...row} name="capOffsetU" />
      <MeshNumber {...row} name="capOffsetV" />
      <MeshNumber {...row} name="edgeRotation" />
      <MeshNumber {...row} name="edgeScaleU" />
      <MeshNumber {...row} name="edgeScaleV" />
      <MeshNumber {...row} name="edgeOffsetU" />
      <MeshNumber {...row} name="edgeOffsetV" />
      <small>Knot 1 starts the edge texture. Select another knot and choose Set seam to move it.</small>
    </details>
    <CheckboxField {...row} labelFirst spec={meshFields.capTop} />
    <CheckboxField {...row} labelFirst spec={meshFields.capBottom} />
    {sweep ? <>
      <MeshNumber {...row} name="trimRepeats" />
      <small>0 uses metres. Whole repeats close at knot 1 with default edge mapping.</small>
      <Section owner={owner} node={node} />
    </> : <>
      {capError && <small role="alert">Adjust the bevel before changing caps. {capError}</small>}
      <MeshNumber {...row} name="bevelRadius" disabled={inactive} />
      <MeshNumber {...row} name="bevelSegments" disabled={inactive} />
    </>}
    <div className={styles.meshRow}>{label}
      <button id={id} type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Hide' : 'Edit'} · {outline.length} knots
      </button>
    </div>
    {expanded && !owner.geometryError && <OutlineEditor selectionKey={field.key}
      definition={definition} readOnly={field.readOnly} onInvalidPreview={field.invalidate}
      validate={value => meshEditError(owner, 'outline', value)}
      onPreview={action(value => {
        if (!value) return field.cancel();
        if (!field.previewing) {
          if (!field.begin(action(() => original.set(undefined)))) return;
          original.set(outline);
        }
        field.preview(value);
      })}
      onCommit={value => {
        if (field.previewing) field.commit();
        else field.set(value);
      }} />}
  </>;
});

const inspectors: Record<MeshShape, { label: string; Fields: React.ComponentType<Props> }> = {
  box: { label: 'Box', Fields: BoxFields },
  cylinder: { label: 'Cylinder', Fields: CylinderFields },
  cone: { label: 'Cone', Fields: ConeFields },
  sphere: { label: 'Sphere', Fields: SphereFields },
  capsule: { label: 'Capsule', Fields: CapsuleFields },
  sweep: { label: 'Sweep', Fields: OutlineFields },
  extrusion: { label: 'Extrusion', Fields: OutlineFields },
  lathe: { label: 'Lathe', Fields: LatheFields },
};

export default observer(function Mesh({ owner, node }: Props) {
  const { project } = useStores();
  const materials = project.getAllItemsOfType(ProjectItemType.Material)
    .flatMap(item => item.itemId == null ? [] : [{ label: item.name, value: item.itemId }]);
  const error = materialManager.getRenderError(owner.materialId.get());
  const row = { owner, node, className: styles.meshRow };
  const type = owner.geometry.type.get();
  const { Fields } = inspectors[type];
  const outline = type === 'extrusion' || type === 'sweep';
  const showEdge = outline || !!owner.edgeMaterialId.get() || owner.edgeMaterialId.override;
  const edgeError = showEdge && materialManager.getRenderError(owner.edgeMaterialId.get());
  const id = React.useId();
  return <div>
    <div className={styles.meshRow}>
      <Property label="Shape" htmlFor={id} sceneNode={node} componentType={ComponentType.Mesh}
        propertyPath="geometry" property={owner.geometry.type} />
      <select id={id} value={type} disabled={meshShapeTypes.length === 1 || node.scene.sceneHistoryPending
        || node.sceneObject.components.Mesh !== owner || !node.scene.isOpenPlacement(node)}
        onChange={event => {
          const next = meshShapeTypes.find(key => key === event.target.value);
          if (next) void node.scene.changeMeshShape(node, next);
        }}>
        {meshShapeTypes.map(key => <option key={key} value={key}>{inspectors[key].label}</option>)}
      </select>
    </div>
    <Fields key={type} owner={owner} node={node} />
    {owner.geometryError && <small role="alert">{owner.geometryError} Showing the last valid shape.</small>}
    <ChoiceField {...row} spec={meshFields.materialId} choices={materials}
      empty={{ label: 'Default lit', value: undefined, override: 0 }} />
    {error && <small role="alert">{error}</small>}
    {showEdge && !outline && <small>Edge Material applies only to Extrusion and Sweep.</small>}
    {showEdge && <ChoiceField {...row} spec={meshFields.edgeMaterialId} choices={materials}
      empty={{ label: 'Use Mesh material', value: undefined, override: 0 }} />}
    {edgeError && <small role="alert">{edgeError}</small>}
    <CheckboxField {...row} labelFirst spec={meshFields.castShadows} />
  </div>;
});
