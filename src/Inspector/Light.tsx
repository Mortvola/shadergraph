import React from 'react';
import ColorPicker from '../Color/ColorPicker';
import NumberInput from './NumberInput';
import styles from './Inspector.module.scss';
import type { MenuItemLike } from '../ContextMenu/types';
import ContextMenu from '../ContextMenu/ContextMenu';
import { ComponentType, type LightPropsInterface, type LightType } from '../Renderer/Types';
import {
  LIGHT_DEFAULT_ATTENUATION, LIGHT_DEFAULT_COLOR, SPOT_LIGHT_DEFAULTS,
  SPOT_MIN_RANGE, SPOT_MIN_OUTER_ANGLE, SPOT_MAX_ANGLE, isSpotLightSetting, type SpotLightSetting,
} from '../Renderer/Properties/LightProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { observer } from 'mobx-react-lite';
import { runInAction } from 'mobx';
import { useStores } from '../State/store';
import { defaultPointShadowDistance, isPointShadowDistance, minPointShadowDistance } from '../Renderer/PointShadowSettings';

type PropsType = {
  lightProps: LightPropsInterface,
  sceneNode: SceneNode,
}

type AttenuationField = keyof typeof LIGHT_DEFAULT_ATTENUATION;

const LightComponent: React.FC<PropsType> = observer(({ lightProps, sceneNode }) => {
  const { scene } = sceneNode;
  const { mainView } = useStores();
  const tracked = sceneNode.sceneObject.isTopLevel && !sceneNode.modifierNode;
  const locked = tracked && scene.sceneHistoryPending;
  const modifier = sceneNode.getTopLevelModifierNode()?.modifierNode;
  const lightTypeLocked = scene.sceneHistoryPending || (!tracked && !modifier);
  const spotLight = lightProps.lightType === 'spot';
  const innerAngle = Math.min(lightProps.spotInnerAngle, lightProps.spotOuterAngle);
  const spotEditStart = React.useRef<number>();
  const colorDragging = React.useRef(false);
  const finishEdit = tracked ? () => scene.finishPropertyEdits() : undefined;

  const attenuationField = (property: AttenuationField) => ({
    path: [property],
    defaultValue: LIGHT_DEFAULT_ATTENUATION[property],
    field: {
      get: () => lightProps[property],
      replace: (value: number) => { lightProps[property] = value; },
    },
  });
  const beginColorGesture = () => {
    scene.finishPropertyEdits();
    colorDragging.current = true;
  };

  const endColorGesture = () => {
    colorDragging.current = false;
    scene.finishPropertyEdits();
  };

  const handleColorChange = (value: number[]) => {
    if (locked) {
      return;
    }
    if (tracked) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.Light,
        path: ['color'],
        grouping: colorDragging.current ? 'gesture' : 'typing',
        defaultValue: [...LIGHT_DEFAULT_COLOR],
        field: {
          get: () => lightProps.color,
          replace: (color: number[]) => { lightProps.color = [...color]; },
        },
      }, value);
    } else {
      runInAction(() => {
        lightProps.color = [...value];
        lightProps.handleChange();
      });
    }
  }

  const changeAttenuation = (property: AttenuationField, value: number) => {
    if (tracked) {
      scene.setComponentProperty(sceneNode, {
        ...attenuationField(property), componentType: ComponentType.Light, grouping: 'typing',
      }, value);
    } else {
      runInAction(() => {
        lightProps[property] = value;
        lightProps.handleChange();
      });
    }
  };

  const [showMenu, setShowMenu] = React.useState<{ x: number, y: number } | null>(null);
  const presetRef = React.useRef<HTMLButtonElement>(null);

  const handleTypeChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    const value = event.target.value as LightType;
    if (lightTypeLocked || value === lightProps.lightType) return;

    setShowMenu(null);
    if (tracked) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.Light,
        path: ['lightType'],
        grouping: 'discrete',
        defaultValue: 'point',
        field: { get: () => lightProps.lightType, replace: (type) => { lightProps.lightType = type; } },
      }, value);
    } else if (modifier) {
      runInAction(() => { lightProps.lightType = value; });
      void scene.saveOverride(sceneNode, ComponentType.Light, { lightType: value }, true);
    }
  };

  const changeSpotSetting = (property: SpotLightSetting, value: number) => {
    if (lightTypeLocked || !isSpotLightSetting(property, value)
      || (property === 'spotInnerAngle' && value > lightProps.spotOuterAngle)
      || (property === 'spotOuterAngle' && value < innerAngle)) {
      return;
    }
    if (tracked) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.Light,
        path: [property],
        grouping: 'typing',
        defaultValue: SPOT_LIGHT_DEFAULTS[property],
        field: {
          get: () => lightProps[property],
          replace: (next: number) => { lightProps[property] = next; },
        },
      }, value);
    } else if (modifier) {
      runInAction(() => { lightProps[property] = value; });
    }
  };

  const finishSpotEdit = (property: SpotLightSetting) => {
    const start = spotEditStart.current;
    spotEditStart.current = undefined;
    if (tracked) {
      scene.finishPropertyEdits();
    } else if (modifier && start !== undefined && start !== lightProps[property]) {
      void scene.saveOverride(sceneNode, ComponentType.Light, { [property]: lightProps[property] }, true);
    }
  };

  const spotFields: { property: SpotLightSetting; label: string; value: number; title: string }[] = [
    { property: 'spotRange', label: 'Range', value: lightProps.spotRange, title: `Scene units, minimum ${SPOT_MIN_RANGE}` },
    { property: 'spotInnerAngle', label: 'Inner Angle (°)', value: innerAngle, title: 'Full angle from 0° up to the outer angle' },
    {
      property: 'spotOuterAngle', label: 'Outer Angle (°)', value: lightProps.spotOuterAngle,
      title: `Full angle from ${SPOT_MIN_OUTER_ANGLE}° to ${SPOT_MAX_ANGLE}°, at least the inner angle`,
    },
  ];

  const shadowProperty = spotLight ? 'spotCastShadows'
    : lightProps.lightType === 'point' ? 'pointCastShadows' : 'castShadows';

  const setCastShadows = (value: boolean) => {
    if (spotLight && lightTypeLocked) return;
    if (tracked) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.Light,
        path: [shadowProperty],
        grouping: 'discrete',
        defaultValue: shadowProperty === 'castShadows',
        field: {
          get: () => lightProps[shadowProperty],
          replace: (castShadows) => { lightProps[shadowProperty] = castShadows; },
        },
      }, value);
    } else if (spotLight && modifier) {
      runInAction(() => { lightProps.spotCastShadows = value; });
      void scene.saveOverride(sceneNode, ComponentType.Light, { spotCastShadows: value }, true);
    } else {
      runInAction(() => {
        lightProps[shadowProperty] = value;
        lightProps.handleChange();
      });
    }
  };

  const changeShadowDistance = (value: number) => {
    if (locked || !isPointShadowDistance(value)) {
      return;
    }
    if (tracked) {
      scene.setComponentProperty(sceneNode, {
        componentType: ComponentType.Light,
        path: ['pointShadowDistance'],
        grouping: 'typing',
        defaultValue: defaultPointShadowDistance,
        field: {
          get: () => lightProps.pointShadowDistance,
          replace: (distance) => { lightProps.pointShadowDistance = distance; },
        },
      }, value);
    } else {
      runInAction(() => {
        lightProps.pointShadowDistance = value;
        lightProps.handleChange();
      });
    }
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
    const [, constant, linear, quadratic] = attenuationPresets[index];
    if (tracked) {
      scene.setComponentProperties(sceneNode, ComponentType.Light, [
        { ...attenuationField('constant'), value: constant },
        { ...attenuationField('linear'), value: linear },
        { ...attenuationField('quadratic'), value: quadratic },
      ]);
    } else {
      runInAction(() => {
        Object.assign(lightProps, { constant, linear, quadratic });
        lightProps.handleChange();
      });
    }
  };

  const menuItems = (): MenuItemLike[] => attenuationPresets.map(([distance], index) => ({
    name: distance.toString(), action: () => setPreset(index),
  }));

  return (
    <div>
      <label className={styles.lightRow}>
        <span>Type:</span>
        <select value={lightProps.lightType} onChange={handleTypeChange} disabled={lightTypeLocked}>
          <option value="point">Point</option>
          <option value="directional">Directional</option>
          <option value="spot">Spot</option>
        </select>
      </label>
      <div className={styles.lightRow}>
        <span>Color:</span>
        <ColorPicker
          value={lightProps.color}
          onChange={handleColorChange}
          onGestureStart={tracked ? beginColorGesture : undefined}
          onGestureEnd={tracked ? endColorGesture : undefined}
          onHistoryStep={tracked ? (direction) => { void scene.stepSceneHistory(direction); } : undefined}
        />
      </div>
      <label className={styles.lightRow}>
        <input
          type="checkbox"
          checked={lightProps[shadowProperty]}
          disabled={spotLight ? lightTypeLocked : locked}
          onChange={(event) => setCastShadows(event.target.checked)}
        />
        Cast Shadows
      </label>
      {spotLight && lightProps.spotCastShadows && sceneNode.active
        && !mainView.hasSpotShadowSlot(lightProps) && (
          <small role="status">Waiting for a spot shadow slot</small>
        )}
      {spotLight && spotFields.map(({ property, label, title, value }) => (
        <label key={property} className={styles.lightRow}>
          {label}
          <NumberInput
            value={value}
            onChange={(next) => changeSpotSetting(property, next)}
            onFocus={() => { spotEditStart.current = lightProps[property]; }}
            onEditEnd={() => finishSpotEdit(property)}
            readOnly={lightTypeLocked}
            title={title}
          />
        </label>
      ))}
      {lightProps.lightType === 'point' && lightProps.pointCastShadows && (
        <label className={styles.lightRow}>
          Shadow Distance
          <NumberInput
            value={lightProps.pointShadowDistance}
            onChange={changeShadowDistance}
            onEditEnd={() => scene.finishPropertyEdits()}
            readOnly={locked}
            title={`Maximum shadow distance in scene units (minimum ${minPointShadowDistance})`}
          />
        </label>
      )}
      {lightProps.lightType === 'point' && lightProps.pointCastShadows && sceneNode.active
        && !mainView.hasPointShadowSlot(lightProps) && (
          <small role="status">Waiting for a point shadow slot</small>
        )}
      {lightProps.lightType === 'point' && (
        <>
          <div>Attenuation:</div>
          <div className={styles.lightAttenuation}>
            <label>
              Constant:
              <NumberInput
                value={lightProps.constant}
                onChange={(value) => changeAttenuation('constant', value)}
                onEditEnd={finishEdit}
                readOnly={locked}
              />
            </label>
            <label>
              Linear:
              <NumberInput
                value={lightProps.linear}
                onChange={(value) => changeAttenuation('linear', value)}
                onEditEnd={finishEdit}
                readOnly={locked}
              />
            </label>
            <label>
              Quadratic:
              <NumberInput
                value={lightProps.quadratic}
                onChange={(value) => changeAttenuation('quadratic', value)}
                onEditEnd={finishEdit}
                readOnly={locked}
              />
            </label>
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
