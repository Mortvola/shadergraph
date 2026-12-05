import type { ProjectInterface } from '../Project/Types/types';
import type { GraphInterface } from './GraphInterface';
import type { ModelerInterface } from './types';

export interface StoreInterface {
  project: ProjectInterface

  graph: GraphInterface | null;

  previewModeler: ModelerInterface;
}
