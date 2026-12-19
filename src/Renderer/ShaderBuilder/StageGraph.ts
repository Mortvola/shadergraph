import { CullMode } from './Types';
import type { GraphNodeDescriptor, GraphStageDescriptor, PropertyDescriptor, ValueDescriptor } from './GraphDescriptor';
import GraphEdge from './GraphEdge';
import { acceptsConnection } from './PortCompatibility';
import { setNextVarid } from './GraphNode';
import Add from './Nodes/Add';
import Clamp from './Nodes/Clamp';
import Combine from './Nodes/Combine';
import Display from './Nodes/Display';
import { BlendMode } from './Types';
import Distance from './Nodes/Distance';
import Divide from './Nodes/Divide';
import Fraction from './Nodes/Fraction';
import Float from './Nodes/Float';
import FWidth from './Nodes/FWidth';
import Inverse from './Nodes/Inverse';
import Lerp from './Nodes/Lerp';
import Max from './Nodes/Max';
import Min from './Nodes/Min';
import Multiply from './Nodes/Multiply';
import PhongShading from './Nodes/PhongShading';
import Power from './Nodes/Power';
import NormalMap from './Nodes/NormalMap';
import SampleTexture from './Nodes/SampleTexture';
import Split from './Nodes/Split';
import Step from './Nodes/Step';
import Subtract from './Nodes/Subtract';
import TextureSize from './Nodes/TextureSize';
import TileAndScroll from './Nodes/TileAndScroll';
import Time from './Nodes/Time';
import Twirl from './Nodes/Twirl';
import UV from './Nodes/UV';
import Vector from './Nodes/Vector';
import VertexColor from './Nodes/VertexColor';
import Voronoi from './Nodes/Voronoi';
import DynamicNumericInput from './Ports/DynamicNumericInput';
import Property from './Property';
import PropertyNode from './PropertyNode';
import { type ShaderModuleSettings } from './Types';
import type {
  GraphEdgeInterface, GraphNodeInterface, InputPortInterface, PropertyInterface, OutputPortInterface,
} from './Types';
import { getLength, getPreviewWidth, isPropertyNode } from './Types';
import Value from './Value';
import ValueNode from './ValueNode';

interface NodeConstructor {
  new (nodeDescriptor: GraphNodeDescriptor): GraphNodeInterface
}

const nodeTable: { name: string, constructor: NodeConstructor }[] = [
  { name: 'NormalMap', constructor: NormalMap },
  { name: 'SampleTexture', constructor: SampleTexture },
  { name: 'Display', constructor: Display },
  { name: 'Distance', constructor: Distance },
  { name: 'Divide', constructor: Divide },
  { name: 'UV', constructor: UV },
  { name: 'Time', constructor: Time },
  { name: 'TileAndScroll', constructor: TileAndScroll },
  { name: 'Fraction', constructor: Fraction },
  { name: 'FWidth', constructor: FWidth },
  { name: 'Inverse', constructor: Inverse },
  { name: 'Max', constructor: Max },
  { name: 'Min', constructor: Min },
  { name: 'Multiply', constructor: Multiply },
  { name: 'Add', constructor: Add },
  { name: 'PhongShading', constructor: PhongShading },
  { name: 'Split', constructor: Split },
  { name: 'Clamp', constructor: Clamp },
  { name: 'Combine', constructor: Combine },
  { name: 'Power', constructor: Power },
  { name: 'Twirl', constructor: Twirl },
  { name: 'Voronoi', constructor: Voronoi },
  { name: 'Lerp', constructor: Lerp },
  { name: 'Step', constructor: Step },
  { name: 'Subtract', constructor: Subtract },
  { name: 'TextureSize', constructor: TextureSize },
  { name: 'VertexColor', constructor: VertexColor },
]

// One authored property can feed multiple sample nodes, including Texture Size.
// Keep its original WGSL name for the first view and allocate aliases only for additional views.
function bindTextureViews(properties: PropertyInterface[], samples: Map<PropertyInterface, SampleTexture[]>) {
  if (!samples.size) return properties;
  const names = new Set(properties.map(p => p.name));
  let index = 0;
  return properties.flatMap(property => {
    const uses = samples.get(property);
    if (!uses) return property;
    const views = new Map<string, PropertyInterface>();
    for (const sample of uses) {
      const { interpretation } = sample;
      let binding = views.get(interpretation);
      if (!binding) {
        let name = property.name;
        if (views.size) {
          do { name = `sampledTexture${index++}`; } while (names.has(name));
          names.add(name);
        }
        binding = {
          name: property.name, value: property.value, builtin: property.builtin, propertyId: property.propertyId,
          textureBinding: { name, interpretation },
        };
        views.set(interpretation, binding);
      }
      if (binding.textureBinding && sample.outputPort.some(port =>
        port.edges.some(edge => edge.input.node instanceof NormalMap && edge.input.name === 'rgb'))) {
        binding.textureBinding.normalFallback = true;
      }
      sample.textureName = binding.textureBinding?.name;
    }
    return [...views.values()];
  });
}

class StageGraph {
  nodes: GraphNodeInterface[] = [];

  edges: GraphEdgeInterface[] = [];

  constructor(graphDescr: GraphStageDescriptor, properties: PropertyInterface[]) {
    const nodes: GraphNodeInterface[] = [];
    const edges: GraphEdgeInterface[] = [];

    console.log('build graph');

    // Create the nodes
    for (const nodeDescr of graphDescr.nodes) {
      // Make sure the id does not already exist.
      const prevNode = nodes.find((n) => nodeDescr.id === n.id);

      if (prevNode) {
        // The id already exists. Find the maxiumum node id and set it to the next one.
        // This may cause links to drop but it is better than losing nodes.
        const maxId = nodes.reduce((prev, n) => (
          Math.max(prev, n.id)
        ), 0);

        nodeDescr.id = maxId + 1;
      }

      let node: GraphNodeInterface | null = null;

      // TODO: The database entries should be updated so that these old names are updated to the new names.
      if (nodeDescr.type === 'display') {
        nodeDescr.type = 'Display';
      }
      else if (nodeDescr.type === 'time') {
        nodeDescr.type = 'Time'
      }
      else if (nodeDescr.type === 'uv') {
        nodeDescr.type = 'UV'
      }

      const tableEntry = nodeTable.find((entry) => entry.name === nodeDescr.type);

      if (tableEntry) {
        node = new tableEntry.constructor(nodeDescr)
      }
      else {
        switch (nodeDescr.type) {
          case 'property': {
            const propertyNode = nodeDescr as PropertyDescriptor;

            // Find property in property table
            const prop = properties.find((p) => p.name === propertyNode.name);

            if (prop) {
              node = new PropertyNode(prop, nodeDescr.id)
            }
            break;
          }

          case 'value': {
            const vnode = nodeDescr as ValueDescriptor;

            if (['vec2f', 'vec3f', 'vec4f'].includes(vnode.dataType)) {
              node = new Vector(new Value(vnode.dataType, vnode.value), vnode.id)
            }
            else if (vnode.dataType === 'float') {
              const float = new Float(vnode.id);
              float.value.value = vnode.value;
              node = float;
            }
            else {
              node = new ValueNode(new Value(vnode.dataType, vnode.value), nodeDescr.id);
            }

            break;
          }

          default:
            console.log(`node type not found: ${nodeDescr.type}`)
        }
      }

      if (node) {
        node.position = { x: nodeDescr.x ?? 0, y: nodeDescr.y ?? 0 }

        if (nodeDescr.portValues) {
          for (const portValue of nodeDescr.portValues) {
            const port = node.inputPorts.find((p) => p.name === portValue.port);

            if (port) {
              if (port instanceof DynamicNumericInput) {
                port.restoreDefault(portValue.value);
                continue;
              }
              switch (port.dataType) {
                case 'float':
                case 'vec2f':
                case 'vec3f':
                case 'vec4f':
                  if (Array.isArray(portValue.value)) {
                    const originalLength = portValue.value.length;
                    portValue.value.length = getLength(port.dataType)

                    for (let i = originalLength; i < portValue.value.length; i += 1) {
                      portValue.value[i] = 0;
                    }
                  }

                  port.value = new Value(port.dataType, portValue.value)

                  break;

                case 'uv':
                  port.value = new Value(port.dataType, 0);
                  break;
              }
            }
          }
        }

        nodes.push(node);
      }
    }

    for (const edgeDescr of graphDescr.edges) {
      const outputNode = nodes.find((n) => n.id === edgeDescr[0].id);
      const inputNode = nodes.find((n) => n.id === edgeDescr[1].id);

      if (outputNode && inputNode) {
        const inputPort = inputNode.inputPorts.find((p) => p.name === edgeDescr[1].port);
        const savedOutputName = edgeDescr[0].port;
        const outputName = outputNode instanceof ValueNode && (
          !savedOutputName || (outputNode instanceof Float && savedOutputName === ValueNode.outputName)
        )
          ? outputNode.outputPort[0]?.name
          : savedOutputName;
        const outputPort = outputNode.outputPort.find((p) => p.name === outputName);

        // Make sure we have an output port, an input port and the input port does
        // not currently have an assigned edge.
        if (outputPort && inputPort && !inputPort.edge) {
          const edge = new GraphEdge(outputPort, inputPort);
          edges.push(edge);
        }
      }
    }

    this.nodes = nodes;
    this.edges = edges;
  }

  createDescriptor(includeConnectedDefaults = false): GraphStageDescriptor {
    return {
      nodes: this.nodes.map((n) => n.createDescriptor(includeConnectedDefaults)),

      edges: this.edges.map((e) => (
        [{
          id: e.output.node.id,
          port: isPropertyNode(e.output.node) ? e.output.node.property.name : e.output.name,
        }, { id: e.input.node.id, port: e.input.name }]
      )),
    }
  }

  getDisplayNode(): Display | undefined {
    return this.nodes.find((n) => n.type === 'Display') as Display;
  }

  private getDependencyOrder(roots: GraphNodeInterface[], skip?: InputPortInterface): GraphNodeInterface[] {
    const ordered: GraphNodeInterface[] = [];
    const active = new Set<GraphNodeInterface>();
    const complete = new Set<GraphNodeInterface>();
    const stack = roots.map((node) => ({ node, leaving: false }));

    while (stack.length) {
      const { node, leaving } = stack.pop()!;
      if (leaving) {
        active.delete(node);
        complete.add(node);
        ordered.push(node);
      }
      else if (!complete.has(node)) {
        if (active.has(node)) {
          throw new Error('The shader graph contains a cycle. Disconnect a wire in the loop and try again.');
        }
        active.add(node);
        stack.push({ node, leaving: true });
        for (const input of node.inputPorts) {
          if (input === skip || !input.active) continue;
          if (input.edge) {
            stack.push({ node: input.edge.output.node, leaving: false });
          }
        }
      }
    }

    return ordered;
  }

  private validateConnections(nodes: GraphNodeInterface[], skip?: InputPortInterface): void {
    for (const inputNode of nodes) {
      for (const port of inputNode.inputPorts) {
        if (port === skip || !port.active || !port.edge || acceptsConnection(port.edge.output, port)) {
          continue;
        }
        const { output, input } = port.edge;
        const from = `${output.node.getName()} #${output.node.id}.${output.name} (${output.getDataType()})`;
        const to = `${input.node.getName()} #${input.node.id}.${input.name}`;
        throw new Error(`Incompatible wire from ${from} to ${to}. Disconnect or replace this wire.`);
      }
    }
  }

  generateCode(
    editMode: boolean, previewPort?: OutputPortInterface,
  ): [string, PropertyInterface[], ShaderModuleSettings] {
    // Inactive branches remain editable and serializable. Only validate the
    // dependencies of the requested output, including for inline previews.
    const display = this.getDisplayNode();
    const outputNode = previewPort?.node ?? display;
    // Keep the wire in the graph but omit a dormant coat roughness branch and its textures.
    const skip = !previewPort && display && !display.usesCoat(editMode) ? display.coatRoughness : undefined;
    const dependencies = this.getDependencyOrder(outputNode ? [outputNode] : this.nodes, skip);
    this.validateConnections(dependencies, skip);

    const settings: ShaderModuleSettings = {
      transparent: false,
      blendMode: BlendMode.Alpha,
      cullMode: CullMode.None,
      depthWriteEnabled: true,
      lit: false,
    }

    // Clear the node priorities
    for (const node of this.nodes) {
      if (node instanceof SampleTexture) node.textureName = undefined;
      node.priority = null;
      node.setVarName(null);
    }

    const properties: PropertyInterface[] = [];
    const samples = new Map<PropertyInterface, SampleTexture[]>();

    if (!previewPort && display) {
      if (!['unlit', 'blinn-phong', 'pbr'].includes(display.model)) {
        throw new Error('Unknown Display lighting model');
      }
      const pbr = display.model === 'pbr';
      if (pbr && (display.settings.transparent || !display.settings.depthWriteEnabled)) {
        throw new Error('PBR requires opaque surfaces with depth writes enabled');
      }
      settings.model = display.model;
      if (pbr && display.usesCoat(editMode)) settings.coat = true;
      if (pbr && display.usesNormal) settings.tangents = true;
      settings.lit = display.model !== 'unlit';

      // Transparency must be disabled if lit is enabled.
      settings.transparent = settings.lit ? false : display.settings.transparent;

      settings.blendMode = display.settings.blendMode;
      settings.cullMode = display.settings.cullMode;
      settings.depthWriteEnabled = display.settings.depthWriteEnabled;
    }

    if (previewPort) {
      settings.transparent = true;
      settings.depthWriteEnabled = false;
    }

    if (outputNode) {
      setNextVarid(0);
      let nextSamplerId = 0;

      outputNode.priority = 0;
      for (const node of dependencies.reverse()) {
        for (const input of node.inputPorts) {
          if (input === skip || !input.active) continue;
          if (input.edge) {
            const upstream = input.edge.output.node;
            upstream.priority = Math.max(upstream.priority ?? 0, (node.priority ?? 0) + 1);
          }
        }
      }

      // Output the instructions.
      const queue = [outputNode];
      const discovered = new Set(queue);

      for (let index = 0; index < queue.length; index++) {
        const node = queue[index];

        if (isPropertyNode(node)) {
          // If we have not added this property to the properties array
          // then add it.
          if (!properties.some((p) => p === node.property)) {
            properties.push(node.property);
          }
        }
        else {
          // For SamplerTexure nodes, find the property in the property list
          // that matches its sampler descriptor. If one is not found then
          // create a property for that sampler descriptor.
          if (node.type === 'SampleTexture' && node.inputPorts[0].edge) {
            const sampleTexture = (node as SampleTexture);
            const source = node.inputPorts[0].edge.output.node;
            if (isPropertyNode(source)) {
              const uses = samples.get(source.property) ?? [];
              uses.push(sampleTexture);
              samples.set(source.property, uses);
            }
            const settings = sampleTexture.samplerSettings;
            const samplerKey = JSON.stringify(settings);
            const sampler = properties.find((p) => (
              p.value.dataType === 'sampler'
              && JSON.stringify(p.value.value) === samplerKey
            ))

            if (sampler) {
              sampleTexture.samplerName = sampler.name;
            }
            else {
              // Property was not found. Create a new property and add it to the
              // property binding list.
              const prop = new Property(`sampler${nextSamplerId}`, 'sampler', settings);
              nextSamplerId += 1;
              properties.push(prop);
              sampleTexture.samplerName = prop.name;
            }
          }

          for (const input of node.inputPorts) {
            if (input === skip || !input.active) continue;
            if (input.edge) {
              const upstream = input.edge.output.node;
              if (!discovered.has(upstream)) {
                discovered.add(upstream);
                queue.push(upstream);
              }
            }
            else if (editMode && !properties.some((p) => p.name === input.constantName)) {
              const value = input.getDefaultValue();
              if (value && value.dataType !== 'uv') {
                properties.push({ name: input.constantName, value, builtin: false });
              }
            }
          }
        }
      }
    }

    const bindings = bindTextureViews(properties, samples);

    // Generate the code

    // Only consider nodes that have had their priority set and
    // output their operations in priority order.
    const visitedNodes = this.nodes.filter((n) => n.priority !== null);
    visitedNodes.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))

    let body = '';
    if (previewPort) {
      const [value, type] = previewPort.getValue(editMode);
      switch (getPreviewWidth(type)) {
        case 1:
          body = `var fragOut = vec4f(vec3f(${value}), 1.0);\n`;
          break;
        case 2:
          body = `var fragOut = vec4f(${value}, 0.0, 1.0);\n`;
          break;
        case 3:
          body = `var fragOut = vec4f(${value}, 1.0);\n`;
          break;
        case 4:
          body = `var fragOut = ${value};\n`;
          break;
        default:
          throw new Error('Choose a numeric or color output to preview.');
      }
    }

    for (const node of visitedNodes) {
      if (node instanceof NormalMap) settings.decodeNormals = true;
      const text = node.output(editMode);
      body = text.concat(body);
    }

    return [body, bindings, settings];
  }
}

export default StageGraph;
