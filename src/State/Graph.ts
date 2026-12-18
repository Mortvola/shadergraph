import { makeObservable, observable, runInAction } from 'mobx';
import type {
  GraphEdgeInterface, GraphNodeInterface, InputPortInterface, OutputPortInterface,
  PropertyInterface, ShaderPreviewChannel, ShaderSource,
} from '../Renderer/ShaderBuilder/Types';
import GraphEdge from '../Renderer/ShaderBuilder/GraphEdge';
import { acceptsConnection } from '../Renderer/ShaderBuilder/PortCompatibility';
import Display from '../Renderer/ShaderBuilder/Nodes/Display';
import type { MaterialInterface, RenderNodeInterface } from '../Renderer/Types';
import type { ShaderDescriptor } from '../Renderer/shaders/ShaderDescriptor';
import Material from '../Renderer/Materials/Material';
import ShaderGraph from '../Renderer/ShaderBuilder/ShaderGraph';
import type { StoreInterface } from './StoreInterface';
import type { GraphInterface } from './GraphInterface';
import { DrawableType } from '../Renderer/Drawables/DrawableInterface';

let nextShaderName = 0;

const getNextShaderName = () => {
  const name = `shader${nextShaderName}`;
  nextShaderName += 1;

  return name;
}

class Graph implements GraphInterface {
  id: number | null = null;

  name = '';

  graph: ShaderGraph;

  dragConnector: { port: OutputPortInterface, point: [number, number] } | null = null;

  wireDropTarget: InputPortInterface | null = null;

  changed = false;

  connectionError: string | null = null;

  previewError: string | null = null;

  previewSource: ShaderSource | null = null;

  previewCompiling = false;

  previewChannel: ShaderPreviewChannel = 'composited';

  private readonly previewOutputs = observable.map<number, OutputPortInterface>(undefined, { deep: false });

  inlinePreviewRevision = 0;

  previewMaterialModel: RenderNodeInterface | null = null;

  private previewRequest = 0;

  private previewUpdateQueued = false;

  selectedNode: GraphNodeInterface | null = null;

  store: StoreInterface;

  constructor(store: StoreInterface, id?: number, name?: string, descriptor?: ShaderDescriptor) {
    this.store = store;

    this.id = id ?? null;

    this.name = name ?? getNextShaderName();

    this.graph = new ShaderGraph(descriptor, true);

    if (this.graph.fragment.nodes.length === 0) {
      const display = new Display();
      display.setPosition(320, 64);
      display.inputPorts[0].value!.value = [0.5, 0.5, 0.5, 1];
      display.inputPorts[1].value!.value = 1;
      this.graph.fragment.nodes = [display];
    }

    makeObservable(this, {
      graph: observable.ref,
      name: observable,
      selectedNode: observable,
      wireDropTarget: observable.ref,
      connectionError: observable,
      previewError: observable,
      previewSource: observable.ref,
      previewCompiling: observable,
      previewChannel: observable,
      inlinePreviewRevision: observable,
      previewMaterialModel: observable.ref,
    });

    this.observeGraph(this.graph);
  }

  private observeGraph(graph: ShaderGraph) {
    for (const node of graph.fragment.nodes) {
      if (node instanceof Display) node.onChange = () => this.schedulePreviewUpdate();
    }

    makeObservable(graph, { properties: observable });
    makeObservable(graph.fragment, {
      nodes: observable,
      edges: observable.shallow,
    });
  }

  restoreSnapshot(name: string, descriptor: ShaderDescriptor): void {
    const graph = new ShaderGraph({ ...descriptor, type: this.graph.type }, true);
    this.observeGraph(graph);
    const selectedNode = graph.fragment.nodes.find((node) => node.id === this.selectedNode?.id);
    const previews = graph.fragment.nodes.flatMap((node) => {
      const previous = this.previewOutputs.get(node.id);
      const port = previous && node.outputPort.find((output) => output.name === previous.name);
      return port ? [[node.id, port] as const] : [];
    });

    this.previewRequest++;
    runInAction(() => {
      this.graph = graph;
      this.name = name;
      this.selectedNode = selectedNode ?? null;
      this.previewOutputs.replace(previews);
      this.dragConnector = null;
      this.wireDropTarget = null;
      this.connectionError = null;
      this.previewError = null;
      this.previewSource = null;
      this.previewCompiling = false;
      this.previewMaterialModel = null;
    });
    void this.applyMaterial();
  }

  setName(name: string): void {
    runInAction(() => {
      this.name = name;
    })
  }

  setDragConnector(connector: { port: OutputPortInterface, point: [number, number] } | null): void {
    this.dragConnector = connector;
  }

  addProperty(property: PropertyInterface): void {
    runInAction(() => {
      property.propertyId ??= crypto.randomUUID();
      this.graph.properties.push(property);
      this.changed = true;
    })
  }

  deleteProperty(property: PropertyInterface): void {
    const index = this.graph.properties.findIndex((p) => p === property);

    if (index !== -1) {
      runInAction(() => {
        this.graph.properties = [
          ...this.graph.properties.slice(0, index),
          ...this.graph.properties.slice(index + 1),
        ];

        this.changed = true;
      })
    }
  }

  setWireDropTarget(input: InputPortInterface | null): void {
    runInAction(() => { this.wireDropTarget = input; });
  }

  canLink(outputPort: OutputPortInterface, inputPort: InputPortInterface, source?: InputPortInterface): boolean {
    return this.getConnectionError(outputPort, inputPort, source) === null;
  }

  private getConnectionError(
    outputPort: OutputPortInterface,
    inputPort: InputPortInterface,
    source?: InputPortInterface,
  ): string | null {
    if (!inputPort.active) return 'Choose a lighting model that uses this input.';
    const visited = new Set<GraphNodeInterface>();
    const pending = [outputPort.node];
    while (pending.length) {
      const node = pending.pop()!;
      if (node === inputPort.node) {
        return 'That connection would create a cycle in the shader graph.';
      }
      if (!visited.has(node)) {
        visited.add(node);
        for (const input of node.inputPorts) {
          if (input.edge) {
            pending.push(input.edge.output.node);
          }
        }
      }
    }
    if (acceptsConnection(outputPort, inputPort)) {
      return this.getDownstreamConnectionError(outputPort, inputPort, source);
    }

    const outputLabel = `${outputPort.node.getName()} (${outputPort.getDataType()})`;
    const destination = `${inputPort.node.getName()}.${inputPort.name}`;
    return `Cannot connect ${outputLabel} to ${destination}.`;
  }

  private getDownstreamConnectionError(
    output: OutputPortInterface,
    input: InputPortInterface,
    source?: InputPortInterface,
  ): string | null {
    if (source === input) {
      return null;
    }

    const previousInput = input.edge;
    const previousSource = source?.edge ?? null;
    const downstream = new Set<GraphEdgeInterface>();
    const visited = new Set<GraphNodeInterface>();
    const pending = source ? [input.node, source.node] : [input.node];
    while (pending.length > 0) {
      const node = pending.pop()!;
      if (visited.has(node)) {
        continue;
      }
      visited.add(node);
      for (const port of node.outputPort) {
        for (const edge of port.edges) {
          if (edge.input.active && edge !== previousInput && edge !== previousSource) {
            downstream.add(edge);
            pending.push(edge.input.node);
          }
        }
      }
    }

    const valid = [...downstream].filter((edge) => acceptsConnection(edge.output, edge.input));
    return runInAction(() => {
      // Resolve types with the proposed input wires before changing the graph.
      input.edge = new GraphEdge(output, input, false);
      if (source) {
        source.edge = null;
      }
      try {
        const broken = valid.find((edge) => !acceptsConnection(edge.output, edge.input));
        if (broken) {
          const from = `${broken.output.node.getName()}.${broken.output.name}`;
          const to = `${broken.input.node.getName()}.${broken.input.name}`;
          return `That wire would make the connection from ${from} to ${to} incompatible.`;
        }
        return null;
      } finally {
        input.edge = previousInput;
        if (source) {
          source.edge = previousSource;
        }
      }
    });
  }

  link(outputPort: OutputPortInterface, inputPort: InputPortInterface, source?: InputPortInterface): void {
    const changed = runInAction(() => {
      if (source === inputPort) {
        return;
      }

      this.connectionError = this.getConnectionError(outputPort, inputPort, source);
      if (this.connectionError) {
        return;
      }
      if (source?.edge) {
        this.delEdge(source.edge);
      }
      if (inputPort.edge?.output !== outputPort) {
        if (inputPort.edge) {
          this.delEdge(inputPort.edge);
        }

        this.graph.fragment.edges.push(new GraphEdge(outputPort, inputPort));
        this.changed = true;
        return true;
      }
    });
    if (changed) {
      this.schedulePreviewUpdate();
    }
  }

  private schedulePreviewUpdate() {
    if (this.previewUpdateQueued) {
      return;
    }
    this.previewUpdateQueued = true;
    // Port notifications can fire before the graph's edge list is updated.
    queueMicrotask(() => {
      this.previewUpdateQueued = false;
      void this.applyMaterial();
    });
  }

  addNode(node: GraphNodeInterface): void {
    if (node instanceof Display) node.onChange = () => this.schedulePreviewUpdate();
    runInAction(() => {
      this.graph.fragment.nodes = this.graph.fragment.nodes.concat(node);
      this.changed = true;
    })
    if (node instanceof Display) this.schedulePreviewUpdate();
  }

  setNodePosition(node: GraphNodeInterface, x: number, y: number): void {
    runInAction(() => {
      node.position!.x = x;
      node.position!.y = y;
      this.changed = true;
    })
  }

  changeNodePosition(node: GraphNodeInterface, deltaX: number, deltaY: number): void {
    runInAction(() => {
      node.position!.x += deltaX;
      node.position!.y += deltaY;
      this.changed = true;
    })
  }

  selectNode(node: GraphNodeInterface | null) {
    runInAction(() => {
      this.selectedNode = node;
    })
  }

  private delEdge(edge: GraphEdgeInterface) {
    edge.unlink()

    // Find the edge in the edge list and remove it
    const index = this.graph.fragment.edges.findIndex((e) => e === edge);

    if (index !== -1) {
      this.graph.fragment.edges = [
        ...this.graph.fragment.edges.slice(0, index),
        ...this.graph.fragment.edges.slice(index + 1),
      ];

      this.changed = true;
    }
  }

  deleteEdge(edge: GraphEdgeInterface): void {
    runInAction(() => {
      this.delEdge(edge);
      this.connectionError = null;
    });
    this.schedulePreviewUpdate();
  }

  deleteNode(node: GraphNodeInterface): void {
    const index = this.graph.fragment.nodes.findIndex((n) => n === node);

    if (index !== -1) {
      runInAction(() => {
        const node = this.graph.fragment.nodes[index];

        // Delete any connected input edges
        for (const inputPort of node.inputPorts) {
          const edge = inputPort.edge;

          if (edge) {
            this.delEdge(edge);
          }
        }

        // Delete any connected output edges
        for (const outputPort of node.outputPort) {
          for (const edge of [...outputPort.edges]) {
            this.delEdge(edge);
          }
        }

        this.graph.fragment.nodes = [
          ...this.graph.fragment.nodes.slice(0, index),
          ...this.graph.fragment.nodes.slice(index + 1),
        ];

        this.changed = true;
        this.connectionError = null;
        this.previewOutputs.delete(node.id);
      });
      this.schedulePreviewUpdate();
    }
  }

  getPreviewOutput(node: GraphNodeInterface): OutputPortInterface | undefined {
    const port = this.previewOutputs.get(node.id);
    return port?.node === node ? port : undefined;
  }

  togglePreviewOutput(port: OutputPortInterface): void {
    runInAction(() => {
      if (this.getPreviewOutput(port.node) === port) {
        this.previewOutputs.delete(port.node.id);
      } else {
        this.previewOutputs.set(port.node.id, port);
      }
    });
  }

  clearPreviewOutputs(): void {
    runInAction(() => { this.previewOutputs.clear(); });
  }

  refreshInlinePreview(): void {
    if (this.previewOutputs.size) {
      runInAction(() => { this.inlinePreviewRevision++; });
    }
  }

  generateInlinePreviewMaterial(port: OutputPortInterface): Promise<MaterialInterface> {
    return Material.create(DrawableType.Mesh, [], { graph: this.graph, root: port });
  }

  setPreviewChannel(channel: ShaderPreviewChannel): void {
    if (this.previewChannel !== channel) {
      runInAction(() => {
        this.previewChannel = channel;
        this.previewError = null;
      });
      void this.applyMainPreviewMaterial();
    }
  }

  applyMaterial(): Promise<void> {
    this.refreshInlinePreview();
    return this.applyMainPreviewMaterial();
  }

  private async applyMainPreviewMaterial(): Promise<void> {
    const modeler = this.store.previewModeler;
    const model = modeler.model;
    if (!model || this.store.graph !== this) {
      return;
    }
    const request = ++this.previewRequest;
    const isCurrent = () =>
      request === this.previewRequest && this.store.graph === this && modeler.model === model;

    runInAction(() => {
      this.previewCompiling = true;
      this.previewSource = null;
      this.previewError = null;
    });
    try {
      const material = await this.generateMaterial((source) => {
        if (isCurrent()) {
          runInAction(() => { this.previewSource = source; });
        }
      });
      if (isCurrent() && material.pipeline.settings.tangents) {
        await modeler.getDrawableNode(model)?.drawable.resource?.prepareTangents();
      }
      if (isCurrent()) {
        modeler.applyMaterial(material);
        runInAction(() => {
          this.previewMaterialModel = model;
          this.previewError = null;
        });
      }
    }
    catch (error) {
      if (isCurrent()) {
        const message = error instanceof Error ? error.message : 'Could not generate the shader preview.';
        runInAction(() => { this.previewError = message });
      }
    }
    finally {
      if (request === this.previewRequest) {
        runInAction(() => { this.previewCompiling = false; });
      }
    }
  }

  private generateMaterial(onShaderSource: (source: ShaderSource) => void): Promise<MaterialInterface> {
    return Material.create(DrawableType.Mesh, [], {
      graph: this.graph,
      previewChannel: this.previewChannel,
      onShaderSource,
    });
  }
}

export default Graph;
