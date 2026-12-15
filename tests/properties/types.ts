import { lightProperties, particleProperties, playerProperties } from '../../src/Properties/Components';
import {
  codec, defineComponent, field, flag, type DescriptorOf, type ValuesOf,
} from '../../src/Properties/Schema';

const light: ValuesOf<typeof lightProperties> = lightProperties.decode();
light.lightType = 'spot';
light.color = [1, 1, 0, 1];
// @ts-expect-error Unknown enum value
light.lightType = 'area';
// @ts-expect-error Colors require four components
light.color = [1, 0, 0];
// @ts-expect-error Values are numbers
light.spotRange = 'Near';
// @ts-expect-error Definitions cannot be changed per instance
lightProperties.fields.color.animatable = false;
// @ts-expect-error Default must match the codec
field(flag, 1);

playerProperties.encodeOverrides({ autoplay: null, clips: [] });
// @ts-expect-error State machines are definition-only
playerProperties.encodeOverrides({ machine: undefined });
// @ts-expect-error Nested values are typed
particleProperties.encodeOverrides({ emissions: { rate: '2' } });

const component = defineComponent('Example', {
  date: field(codec('date', value => new Date(String(value)), (date: Date) => date.toISOString()), new Date()),
  transient: field(flag, false, { serializable: false }),
});
const values = component.decode();
const saved: DescriptorOf<typeof component> = component.encode(values);
saved.date.toUpperCase();
values.date.getTime();
// @ts-expect-error A serialized date is a string
saved.date.getTime();
// @ts-expect-error Session state is excluded
saved.transient = true;
component.encodeOverrides({ date: new Date() }).date?.toUpperCase();
component.decodeOverrides({ date: '2000-01-01' }).date?.getTime();
