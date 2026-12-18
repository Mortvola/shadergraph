import { observable } from 'mobx';
import Entity from '../../State/Entity';
import type { TextureInterface } from '../../State/types';

class Texture extends Entity implements TextureInterface {
  @observable
  accessor flipY: boolean;

  @observable
  accessor updatingFlipY = false;

  // Upload each representation lazily. Explicit color and data views share the same bytes.
  texture?: GPUTexture;
  explicitTexture?: GPUTexture;

  constructor(id: number, name: string, flipY: boolean) {
    super(id, name)

    this.flipY = flipY;
  }
}

export default Texture;
