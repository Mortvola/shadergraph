import PropsBase from './PropsBase';
import { PSBoolean } from './Property';

export type CubePropsDescriptor = {
  castShadows?: boolean;
};

export default class CubeProps extends PropsBase {
  readonly castShadows: PSBoolean;

  constructor(descriptor?: CubePropsDescriptor) {
    super();
    this.castShadows = new PSBoolean(descriptor?.castShadows, true);
  }

  toDescriptor(overridesOnly: boolean) {
    const castShadows = this.castShadows.toDescriptor(overridesOnly);
    return castShadows === undefined ? undefined : { castShadows };
  }
}
