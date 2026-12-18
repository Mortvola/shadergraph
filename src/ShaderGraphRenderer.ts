import { store } from './State/store';
import Renderer2d from './Renderer2d';
import { getPreviewWidth, type OutputPortInterface, type PortInterface } from './Renderer/ShaderBuilder/Types';
import { getPortColor } from './ShaderEditor/portColor';

class ShaderGraphRenderer extends Renderer2d {
  constructor(interactive = true) {
    super(interactive)
  }

  connectionPoint(port: PortInterface): [number, number] {
    return [
      (port.node.position!.x + this.translate[0])* this.scale
        + (this.origin.x - this.origin.x * this.scale) + port.offsetX,
      (port.node.position!.y + this.translate[1]) * this.scale
        + (this.origin.y - this.origin.y * this.scale) + port.offsetY,
    ]
  }

  private drawWire(
    ctx: CanvasRenderingContext2D,
    [startX, startY]: [number, number],
    [endX, endY]: [number, number],
    output: OutputPortInterface,
  ) {
    const dx = endX - startX;
    const dy = endY - startY;
    const distance = Math.hypot(dx, dy);
    const handle = Math.min(70, Math.max(12, distance / 3));
    const bend = dx < 0 && Math.abs(dy) < 24 ? -24 : 0;
    const controlX1 = startX + handle;
    const controlY1 = startY + bend;
    const controlX2 = endX - handle;
    const controlY2 = endY + bend;
    const type = output.getDataType();
    const strandCount = Math.max(1, getPreviewWidth(type));

    ctx.beginPath();
    ctx.strokeStyle = getPortColor(type);

    if (strandCount === 1) {
      ctx.moveTo(startX, startY);
      ctx.bezierCurveTo(controlX1, controlY1, controlX2, controlY2, endX, endY);
      ctx.stroke();
      return;
    }

    const samples = Math.max(16, Math.min(64, Math.ceil(distance / 8)));
    const points = Array.from({ length: samples + 1 }, (_, index) => {
      const t = index / samples;
      const u = 1 - t;
      const x = u ** 3 * startX + 3 * u * u * t * controlX1 + 3 * u * t * t * controlX2 + t ** 3 * endX;
      const y = u ** 3 * startY + 3 * u * u * t * controlY1 + 3 * u * t * t * controlY2 + t ** 3 * endY;
      const tangentX = u * u * (controlX1 - startX) + 2 * u * t * (controlX2 - controlX1) + t * t * (endX - controlX2);
      const tangentY = u * u * (controlY1 - startY) + 2 * u * t * (controlY2 - controlY1) + t * t * (endY - controlY2);
      const tangentLength = Math.hypot(tangentX, tangentY) || 1;
      // Taper the strands into the shared port or pointer position.
      const spacing = 2.75 * Math.min(1, Math.min(t, u) * Math.max(distance, handle) / 16);
      return {
        x, y,
        offsetX: -tangentY / tangentLength * spacing,
        offsetY: tangentX / tangentLength * spacing,
      };
    });

    for (let strand = 0; strand < strandCount; strand++) {
      const offset = strand - (strandCount - 1) / 2;
      ctx.moveTo(startX, startY);
      for (const point of points) {
        ctx.lineTo(point.x + offset * point.offsetX, point.y + offset * point.offsetY);
      }
    }
    ctx.stroke();
  }

  drawFrame = () => {
    const ctx = this.ctx;
    const graph = store.graph;
    if (!ctx || !graph) {
      return;
    }

    ctx.clearRect(0, 0, this.element?.width ?? 0, this.element?.height ?? 0);
    ctx.save();
    ctx.lineJoin = 'round';
    for (const { output, input } of graph.graph.fragment.edges) {
      if (!input.active) continue;
      this.drawWire(ctx, this.connectionPoint(output), this.connectionPoint(input), output);
    }
    const drag = graph.dragConnector;
    if (drag) {
      this.drawWire(ctx, this.connectionPoint(drag.port), drag.point, drag.port);
    }
    ctx.restore();
  };

}

export default ShaderGraphRenderer;
