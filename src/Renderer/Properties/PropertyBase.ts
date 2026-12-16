import { observable } from 'mobx';
import type { PropertyBaseInterface } from './Types';

class PropertyBase implements PropertyBaseInterface {
  @observable
  accessor override = false;
}

export default PropertyBase;
