import type { MaterialInterface, RenderNodeInterface } from '../Renderer/Types';
import type { ShaderDescriptor } from '../Renderer/shaders/ShaderDescriptor';
import type ShaderGraph from '../Renderer/ShaderBuilder/ShaderGraph';
import type {
  GraphEdgeInterface, GraphNodeInterface, InputPortInterface, OutputPortInterface,
  PropertyInterface, ShaderPreviewChannel, ShaderSource,
} from '../Renderer/ShaderBuilder/Types';

export interface GraphInterface {
  id: number | null;

  name: string;

  changed: boolean;

  graph: ShaderGraph;

  selectedNode: GraphNodeInterface | null;

  dragConnector: { port: OutputPortInterface, point: [number, number] } | null;

  setName(name: string): void;

  restoreSnapshot(name: string, descriptor: ShaderDescriptor): void;

  selectNode(node: GraphNodeInterface | null): void;

  deleteNode(node: GraphNodeInterface): void;

  setNodePosition(node: GraphNodeInterface, x: number, y: number): void;

  changeNodePosition(node: GraphNodeInterface, deltaX: number, deltaY: number): void;

  deleteEdge(edge: GraphEdgeInterface): void;

  wireDropTarget: InputPortInterface | null;

  setWireDropTarget(input: InputPortInterface | null): void;

  canLink(outputPort: OutputPortInterface, inputPort: InputPortInterface, source?: InputPortInterface): boolean;

  link(outputPort: OutputPortInterface, inputPort: InputPortInterface, source?: InputPortInterface): void;

  connectionError: string | null;

  previewError: string | null;

  previewSource: ShaderSource | null;

  previewCompiling: boolean;

  previewChannel: ShaderPreviewChannel;

  setPreviewChannel(channel: ShaderPreviewChannel): void;

  getPreviewOutput(node: GraphNodeInterface): OutputPortInterface | undefined;

  togglePreviewOutput(port: OutputPortInterface): void;

  clearPreviewOutputs(): void;

  readonly inlinePreviewRevision: number;

  refreshInlinePreview(): void;

  generateInlinePreviewMaterial(port: OutputPortInterface): Promise<MaterialInterface>;

  previewMaterialModel: RenderNodeInterface | null;

  setDragConnector(connector: { port: OutputPortInterface, point: [number, number] } | null): void;

  addProperty(property: PropertyInterface): void;

  deleteProperty(property: PropertyInterface): void;

  applyMaterial(): Promise<void>;

  addNode(node: GraphNodeInterface): void;
}

