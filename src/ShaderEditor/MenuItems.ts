import { store } from '../State/store';
import Add from '../Renderer/ShaderBuilder/Nodes/Add';
import Display from '../Renderer/ShaderBuilder/Nodes/Display';
import Fraction from '../Renderer/ShaderBuilder/Nodes/Fraction';
import Multiply from '../Renderer/ShaderBuilder/Nodes/Multiply';
import NormalMap from '../Renderer/ShaderBuilder/Nodes/NormalMap';
import SampleTexture from '../Renderer/ShaderBuilder/Nodes/SampleTexture';
import TileAndScroll from '../Renderer/ShaderBuilder/Nodes/TileAndScroll';
import Time from '../Renderer/ShaderBuilder/Nodes/Time';
import UV from '../Renderer/ShaderBuilder/Nodes/UV';
import Vector from '../Renderer/ShaderBuilder/Nodes/Vector';
import PropertyNode from '../Renderer/ShaderBuilder/PropertyNode';
import type { GraphNodeInterface } from '../Renderer/ShaderBuilder/Types';
import Value from '../Renderer/ShaderBuilder/Value';
import PhongShading from '../Renderer/ShaderBuilder/Nodes/PhongShading';
import Combine from '../Renderer/ShaderBuilder/Nodes/Combine';
import Split from '../Renderer/ShaderBuilder/Nodes/Split';
import Twirl from '../Renderer/ShaderBuilder/Nodes/Twirl';
import Voronoi from '../Renderer/ShaderBuilder/Nodes/Voronoi';
import Power from '../Renderer/ShaderBuilder/Nodes/Power';
import type { MenuActionRecord, MenuItemLike } from '../ContextMenu/types';
import Lerp from '../Renderer/ShaderBuilder/Nodes/Lerp';
import Subtract from '../Renderer/ShaderBuilder/Nodes/Subtract';
import VertexColor from '../Renderer/ShaderBuilder/Nodes/VertexColor';
import Step from '../Renderer/ShaderBuilder/Nodes/Step';
import Clamp from '../Renderer/ShaderBuilder/Nodes/Clamp';
import Float from '../Renderer/ShaderBuilder/Nodes/Float';
import Min from '../Renderer/ShaderBuilder/Nodes/Min';
import Max from '../Renderer/ShaderBuilder/Nodes/Max';
import FWidth from '../Renderer/ShaderBuilder/Nodes/FWidth';
import Divide from '../Renderer/ShaderBuilder/Nodes/Divide';
import TextureSize from '../Renderer/ShaderBuilder/Nodes/TextureSize';
import Inverse from '../Renderer/ShaderBuilder/Nodes/Inverse';
import Distance from '../Renderer/ShaderBuilder/Nodes/Distance';
import { shaderGraphRenderer } from '../Main';
import type { DataType, NodeType } from '../Renderer/ShaderBuilder/GraphDescriptor';
import { getNodeDescription } from './NodeDescriptions';

function addNode(node: GraphNodeInterface, x: number, y: number) {
  node.position = { x, y };
  store.graph?.addNode(node)
}

function nodeMenuItem(type: NodeType, Node: new () => GraphNodeInterface, name: string = type): MenuActionRecord {
  return {
    name,
    description: getNodeDescription(type),
    action: (x, y) => {
      const point = shaderGraphRenderer.screenToViewPoint(x, y);
      addNode(new Node(), point[0], point[1]);
    },
  };
}

const propertyMenu = (): MenuItemLike[] => (
  store.graph?.graph.properties.map((p) => ({
    name: p.name, action: (x: number, y: number) => {
      const node = new PropertyNode(p)
      addNode(node, x, y);
    },
  })) ?? []
)

const values = (): MenuItemLike[] => (
  [1, 2, 3, 4].map((v) => ({
    name: v === 1 ? 'float' : `vector${v}`,
    action: (x: number, y: number) => {
      let node: GraphNodeInterface | undefined = undefined

      if (v === 1) {
        node = new Float();
      }
      else {
        const types: DataType[] = ['vec2f', 'vec3f', 'vec4f']
        node = new Vector(new Value(types[v - 2], new Array(v).fill(0)));
      }

      addNode(node, x, y);
    },
  }))
)

const math = (): MenuItemLike[] => ([
  nodeMenuItem('Add', Add),
  nodeMenuItem('Subtract', Subtract),
  nodeMenuItem('Multiply', Multiply),
  nodeMenuItem('Divide', Divide),
  nodeMenuItem('Power', Power),
  nodeMenuItem('Inverse', Inverse),
  nodeMenuItem('Lerp', Lerp),
  nodeMenuItem('Max', Max),
  nodeMenuItem('Min', Min),
])

export const menuItems = (): MenuItemLike[] => ([
  { name: 'Properties', submenu: propertyMenu },
  { name: 'Values', submenu: values },
  { name: 'Math', submenu: math },
  nodeMenuItem('Clamp', Clamp),
  nodeMenuItem('Combine', Combine),
  nodeMenuItem('Display', Display),
  nodeMenuItem('Distance', Distance),
  nodeMenuItem('Fraction', Fraction),
  nodeMenuItem('FWidth', FWidth),
  nodeMenuItem('PhongShading', PhongShading, 'Phong Shading'),
  nodeMenuItem('NormalMap', NormalMap, 'Normal Map'),
  nodeMenuItem('SampleTexture', SampleTexture),
  nodeMenuItem('Split', Split),
  nodeMenuItem('Step', Step),
  nodeMenuItem('TileAndScroll', TileAndScroll),
  nodeMenuItem('Time', Time),
  nodeMenuItem('TextureSize', TextureSize),
  nodeMenuItem('Twirl', Twirl),
  nodeMenuItem('UV', UV),
  nodeMenuItem('VertexColor', VertexColor, 'Vertex Color'),
  nodeMenuItem('Voronoi', Voronoi),
])
