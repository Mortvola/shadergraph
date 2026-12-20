import React from 'react';
import { observer } from 'mobx-react-lite';
import ContextMenu from '../ContextMenu/ContextMenu';
import { ComponentType } from '../Renderer/Types';
import type LightProps from '../Renderer/Properties/LightProps';
import type SceneNode from '../Scene/Types/SceneNode';
import { useStores } from '../State/store';
import { CheckboxField, ColorField, EnumField, NumberField } from './Fields/Controls';
import { lightFields as fields } from './Fields/LightFields';
import { useInspectorField } from './Fields/Binding';
import styles from './Inspector.module.scss';

type PropsType = {
  lightProps: LightProps,
  sceneNode: SceneNode,
}

const attenuation = ['constant', 'linear', 'quadratic'] as const;

const Attenuation = observer(function Attenuation({ lightProps, sceneNode }: PropsType) {
  const [menu, setMenu] = React.useState<{ x: number, y: number } | null>(null);
  const linear = useInspectorField(sceneNode, fields.linear, lightProps);
  const menuItems = () => attenuationPresets.map(([distance, ...values]) => ({
    name: distance.toString(),
    action: () => {
      if (linear.readOnly) return;
      sceneNode.scene.setComponentProperties(sceneNode, ComponentType.Light, attenuation.map((key, index) => ({
        ...fields[key].target(lightProps, sceneNode), value: values[index],
      })));
    },
  }));

  return <>
    <div>Attenuation:</div>
    <div className={styles.lightAttenuation}>
      {attenuation.map(key => <NumberField key={key} node={sceneNode} owner={lightProps} spec={fields[key]} />)}
      <button type="button" disabled={linear.readOnly} onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({ x: rect.left, y: rect.bottom });
      }}>Presets</button>
    </div>
    {menu && <ContextMenu menuItems={menuItems} {...menu} onClose={() => setMenu(null)} />}
  </>;
});

const LightComponent: React.FC<PropsType> = observer(({ lightProps, sceneNode }) => {
  const { mainView } = useStores();
  const row = { node: sceneNode, owner: lightProps, className: styles.lightRow };
  const point = lightProps.lightType === 'point';
  const spot = lightProps.lightType === 'spot';
  const shadows = spot ? fields.spotCastShadows : point ? fields.pointCastShadows : fields.castShadows;
  return (
    <div>
      <EnumField {...row} spec={fields.lightType} />
      <EnumField {...row} spec={fields.lightingMode} />
      <NumberField {...row} spec={fields.luminousFlux} />
      <NumberField {...row} spec={fields.illuminance} />
      <NumberField {...row} spec={fields.sourceRadius} />
      <CheckboxField {...row} spec={fields.useTemperature} />
      <NumberField {...row} spec={fields.temperatureK} />
      <ColorField {...row} spec={fields.color} />
      <CheckboxField {...row} spec={shadows} />
      {spot && lightProps.spotCastShadows && sceneNode.active
        && !mainView.hasSpotShadowSlot(lightProps.runtime) && (
          <small role="status">Waiting for a spot shadow slot</small>
        )}
      <NumberField {...row} spec={fields.spotRange} />
      <NumberField {...row} spec={fields.spotInnerAngle}
        displayValue={Math.min(lightProps.spotInnerAngle, lightProps.spotOuterAngle)} />
      <NumberField {...row} spec={fields.spotOuterAngle} />
      <NumberField {...row} spec={fields.pointShadowDistance} />
      {point && lightProps.pointCastShadows && sceneNode.active
        && !mainView.hasPointShadowSlot(lightProps.runtime) && (
          <small role="status">Waiting for a point shadow slot</small>
        )}
      {point && lightProps.lightingMode === 'Legacy' && <Attenuation lightProps={lightProps} sceneNode={sceneNode} />}
    </div>
  );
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
