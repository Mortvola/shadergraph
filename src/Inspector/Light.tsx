import React from 'react';
import ColorPicker from '../Color/ColorPicker';
import NumberInput from './NumberInput';
import Property from './Property';
import styles from './Inspector.module.scss';
import type { MenuItemLike } from '../ContextMenu/types';
import ContextMenu from '../ContextMenu/ContextMenu';
import { ComponentType, type LightPropsInterface, type LightType } from '../Renderer/Types';
import {
  type default as LightProps, type LIGHT_DEFAULT_ATTENUATION,
  SPOT_MIN_RANGE, SPOT_MIN_OUTER_ANGLE, SPOT_MAX_ANGLE, type SpotLightSetting,
} from '../Renderer/Properties/LightProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { observer } from 'mobx-react-lite';
import { lightTarget } from '../Properties/Editing';
import type { PropertyEdit } from '../Scene/Types/Types';
import { useStores } from '../State/store';
import { minPointShadowDistance } from '../Renderer/PointShadowSettings';

type PropsType = {
  lightProps: LightProps,
  sceneNode: SceneNode,
}

type AttenuationField = keyof typeof LIGHT_DEFAULT_ATTENUATION;

const LightComponent: React.FC<PropsType> = observer(({ lightProps, sceneNode }) => {
  const { scene } = sceneNode;
  const { mainView } = useStores();
  const tracked = sceneNode.sceneObject.isTopLevel && !sceneNode.modifierNode;
  const modifier = sceneNode.getTopLevelModifierNode()?.modifierNode;
  const locked = scene.sceneHistoryPending || (!tracked && !modifier);
  const prefix = React.useId();
  const overrides = !tracked && modifier
    ? modifier.modifications.get(sceneNode.getPathId(modifier))?.sceneObject[ComponentType.Light]
    : undefined;
  const propertyLabel = (key: keyof LightPropsInterface, label: string) => (
    <Property
      label={label}
      htmlFor={key === 'color' ? undefined : prefix + key}
      property={{ override: typeof overrides === 'object' && Object.hasOwn(overrides, key) }}
      sceneNode={sceneNode}
      componentType={ComponentType.Light}
      propertyPath={key}
    />
  );
  const spotLight = lightProps.lightType === 'spot';
  const innerAngle = Math.min(lightProps.spotInnerAngle, lightProps.spotOuterAngle);
  const numberPreview = React.useRef<PropertyEdit<number>>();
  const colorEdit = React.useRef<PropertyEdit<number[]>>();
  React.useEffect(() => () => {
    numberPreview.current?.cancel();
    numberPreview.current = undefined;
    colorEdit.current?.cancel();
    colorEdit.current = undefined;
  }, [sceneNode]);

  const numberEdit = (key: AttenuationField | SpotLightSetting | 'pointShadowDistance') => ({
    id: prefix + key,
    onEditCancel: tracked ? undefined : () => numberPreview.current?.cancel(),
    onFocus: () => {
      if (!locked && !tracked) numberPreview.current = scene.beginPropertyEdit(sceneNode, lightTarget(lightProps, key));
    },
    onChange: (value: number) => {
      if (locked) return;
      if (numberPreview.current) numberPreview.current.preview(value);
      else scene.setComponentProperty(sceneNode, { ...lightTarget(lightProps, key), grouping: 'typing' }, value);
    },
    onEditEnd: () => {
      if (numberPreview.current) numberPreview.current.commit();
      else scene.finishPropertyEdits();
      numberPreview.current = undefined;
    },
  });

  const beginColorGesture = () => {
    if (!locked) colorEdit.current = scene.beginPropertyEdit(sceneNode, lightTarget(lightProps, 'color'));
  };

  const endColorGesture = (cancelled = false) => {
    const edit = colorEdit.current;
    colorEdit.current = undefined;
    if (cancelled) edit?.cancel();
    else if (edit) edit.commit();
    else scene.finishPropertyEdits();
  };

  const handleColorChange = (value: number[]) => {
    if (locked) return;
    if (colorEdit.current) colorEdit.current.preview(value);
    else scene.setComponentProperty(sceneNode, { ...lightTarget(lightProps, 'color'), grouping: 'typing' }, value);
  };

  const [showMenu, setShowMenu] = React.useState<{ x: number, y: number } | null>(null);
  const presetRef = React.useRef<HTMLButtonElement>(null);

  const handleTypeChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    const value = event.target.value as LightType;
    if (locked || value === lightProps.lightType) return;

    setShowMenu(null);
    scene.setComponentProperty(sceneNode, { ...lightTarget(lightProps, 'lightType'), grouping: 'discrete' }, value);
  };

  const spotFields: { property: SpotLightSetting; label: string; value: number; title: string }[] = [
    {
      property: 'spotRange', label: 'Range', value: lightProps.spotRange,
      title: `Scene units, minimum ${SPOT_MIN_RANGE}`,
    },
    {
      property: 'spotInnerAngle', label: 'Inner Angle (°)', value: innerAngle,
      title: 'Full angle from 0° up to the outer angle',
    },
    {
      property: 'spotOuterAngle', label: 'Outer Angle (°)', value: lightProps.spotOuterAngle,
      title: `Full angle from ${SPOT_MIN_OUTER_ANGLE}° to ${SPOT_MAX_ANGLE}°, at least the inner angle`,
    },
  ];

  const shadowProperty = spotLight ? 'spotCastShadows'
    : lightProps.lightType === 'point' ? 'pointCastShadows' : 'castShadows';

  const setCastShadows = (value: boolean) => {
    if (locked) return;
    scene.setComponentProperty(sceneNode, { ...lightTarget(lightProps, shadowProperty), grouping: 'discrete' }, value);
  };

  const handlePresetClick = () => {
    if (!showMenu) {
      const element = presetRef.current;

      if (element) {
        const rect = element.getBoundingClientRect();

        setShowMenu({ x: rect.left, y: rect.bottom })
      }
    }
  }

  const handleMenuClose = () => {
    setShowMenu(null);
  }

  const setPreset = (index: number) => {
    if (locked) return;
    const [, constant, linear, quadratic] = attenuationPresets[index];
    scene.setComponentProperties(sceneNode, ComponentType.Light, [
      { ...lightTarget(lightProps, 'constant'), value: constant },
      { ...lightTarget(lightProps, 'linear'), value: linear },
      { ...lightTarget(lightProps, 'quadratic'), value: quadratic },
    ]);
  };

  const menuItems = (): MenuItemLike[] => attenuationPresets.map(([distance], index) => ({
    name: distance.toString(), action: () => setPreset(index),
  }));

  return (
    <div>
      <div className={styles.lightRow}>
        {propertyLabel('lightType', 'Type')}
        <select id={prefix + 'lightType'} value={lightProps.lightType} onChange={handleTypeChange} disabled={locked}>
          <option value="point">Point</option>
          <option value="directional">Directional</option>
          <option value="spot">Spot</option>
        </select>
      </div>
      <div className={styles.lightRow}>
        {propertyLabel('color', 'Color')}
        <ColorPicker
          value={lightProps.color}
          onChange={handleColorChange}
          onGestureStart={beginColorGesture}
          onGestureEnd={endColorGesture}
          onHistoryStep={(direction) => { void scene.stepSceneHistory(direction); }}
        />
      </div>
      <div className={styles.lightRow}>
        <input
          id={prefix + shadowProperty}
          type="checkbox"
          checked={lightProps[shadowProperty]}
          disabled={locked}
          onChange={(event) => setCastShadows(event.target.checked)}
        />
        {propertyLabel(shadowProperty, 'Cast Shadows')}
      </div>
      {spotLight && lightProps.spotCastShadows && sceneNode.active
        && !mainView.hasSpotShadowSlot(lightProps.runtime) && (
          <small role="status">Waiting for a spot shadow slot</small>
        )}
      {spotLight && spotFields.map(({ property, label, title, value }) => (
        <div key={property} className={styles.lightRow}>
          {propertyLabel(property, label)}
          <NumberInput
            value={value}
            {...numberEdit(property)}
            readOnly={locked}
            title={title}
          />
        </div>
      ))}
      {lightProps.lightType === 'point' && lightProps.pointCastShadows && (
        <div className={styles.lightRow}>
          {propertyLabel('pointShadowDistance', 'Shadow Distance')}
          <NumberInput
            value={lightProps.pointShadowDistance}
            {...numberEdit('pointShadowDistance')}
            readOnly={locked}
            title={`Maximum shadow distance in scene units (minimum ${minPointShadowDistance})`}
          />
        </div>
      )}
      {lightProps.lightType === 'point' && lightProps.pointCastShadows && sceneNode.active
        && !mainView.hasPointShadowSlot(lightProps.runtime) && (
          <small role="status">Waiting for a point shadow slot</small>
        )}
      {lightProps.lightType === 'point' && (
        <>
          <div>Attenuation:</div>
          <div className={styles.lightAttenuation}>
            {(['constant', 'linear', 'quadratic'] as const).map(key => (
              <div key={key}>
                {propertyLabel(key, key[0].toUpperCase() + key.slice(1))}
                <NumberInput value={lightProps[key]} {...numberEdit(key)} readOnly={locked} />
              </div>
            ))}
            <button type="button" ref={presetRef} onClick={handlePresetClick} disabled={locked}>Presets</button>
          </div>
          {
            showMenu
              ? <ContextMenu menuItems={menuItems} x={showMenu.x} y={showMenu.y} onClose={handleMenuClose} />
              : null
          }
        </>
      )}
    </div>
  )
});

// From wiki.ogre3d.org
const attenuationPresets: number[][] = [
  [3250, 1.0, 0.0014, 0.000007],
  [600, 1.0, 0.007, 0.0002],
  [325, 1.0, 0.014, 0.0007],
  [200, 1.0, 0.022, 0.0019],
  [160, 1.0, 0.027, 0.0028],
  [100, 1.0, 0.045, 0.0075],
  [65, 1.0, 0.07, 0.017],
  [50, 1.0, 0.09, 0.032],
  [32, 1.0, 0.14, 0.07],
  [20, 1.0, 0.22, 0.20],
  [13, 1.0, 0.35, 0.44],
  [7, 1.0, 0.7, 1.8],
]

export default LightComponent;
