import { lightTarget } from '../../Properties/Editing';
import { lightProperties } from '../../Properties/Components';
import { ComponentType, type LightPropsInterface } from '../../Renderer/Types';
import { inspectorField } from './Metadata';

const point = (light: LightPropsInterface) => light.lightType === 'point';
const spot = (light: LightPropsInterface) => light.lightType === 'spot';
const physical = (light: LightPropsInterface) => light.lightingMode === 'Physical';
const local = (light: LightPropsInterface) => physical(light) && light.lightType !== 'directional';
const attenuation = (light: LightPropsInterface) => point(light) && !physical(light);
const shadows = 'Cast Shadows';
const light = ComponentType.Light;
const { spotRange, pointShadowDistance, spotInnerAngle, spotOuterAngle } = lightProperties.fields;

export const lightFields = {
  lightingMode: inspectorField(light, 'lightingMode', { label: 'Lighting Mode' }, lightTarget),
  luminousFlux: inspectorField(light, 'luminousFlux', {
    label: 'Luminous Flux (lm)', visible: local, tooltip: 'Total emitted light after fixture losses',
  }, lightTarget),
  illuminance: inspectorField(light, 'illuminance', {
    label: 'Illuminance (lx)', visible: l => physical(l) && l.lightType === 'directional',
  }, lightTarget),
  sourceRadius: inspectorField(light, 'sourceRadius', {
    label: 'Source Radius (m)', visible: local,
    tooltip: 'Limits near-field brightness. Minimum effective radius 0.01 m',
  }, lightTarget),
  useTemperature: inspectorField(light, 'useTemperature', { label: 'Use Temperature', visible: physical }, lightTarget),
  temperatureK: inspectorField(light, 'temperatureK', {
    label: 'Temperature (K)', visible: l => physical(l) && l.useTemperature,
    tooltip: '1000–40000 K, multiplied by Color',
  }, lightTarget),
  lightType: inspectorField(light, 'lightType', { label: 'Type' }, lightTarget),
  color: inspectorField(light, 'color', { label: 'Color' }, lightTarget),
  castShadows: inspectorField(light, 'castShadows', {
    label: shadows, visible: props => props.lightType === 'directional',
  }, lightTarget),
  pointCastShadows: inspectorField(light, 'pointCastShadows', {
    label: shadows, visible: point,
  }, lightTarget),
  spotCastShadows: inspectorField(light, 'spotCastShadows', {
    label: shadows, visible: spot,
  }, lightTarget),
  pointShadowDistance: inspectorField(light, 'pointShadowDistance', {
    label: 'Shadow Distance', visible: props => point(props) && props.pointCastShadows,
    unit: 'scene units', tooltip: `Maximum shadow distance in scene units (minimum ${pointShadowDistance.codec.min})`,
  }, lightTarget),
  spotRange: inspectorField(light, 'spotRange', {
    label: 'Range', visible: spot, unit: 'scene units', tooltip: `Scene units, minimum ${spotRange.codec.min}`,
  }, lightTarget),
  spotInnerAngle: inspectorField(light, 'spotInnerAngle', {
    label: 'Inner Angle (°)', visible: spot, unit: '°',
    tooltip: `Full angle from ${spotInnerAngle.codec.min}° up to the outer angle`,
  }, lightTarget),
  spotOuterAngle: inspectorField(light, 'spotOuterAngle', {
    label: 'Outer Angle (°)', visible: spot, unit: '°',
    tooltip: `Full angle from ${spotOuterAngle.codec.min}° to ${spotOuterAngle.codec.max}°, at least the inner angle`,
  }, lightTarget),
  constant: inspectorField(light, 'constant', {
    label: 'Constant', visible: attenuation,
  }, lightTarget),
  linear: inspectorField(light, 'linear', { label: 'Linear', visible: attenuation }, lightTarget),
  quadratic: inspectorField(light, 'quadratic', {
    label: 'Quadratic', visible: attenuation,
  }, lightTarget),
} satisfies Record<keyof LightPropsInterface, unknown>;
