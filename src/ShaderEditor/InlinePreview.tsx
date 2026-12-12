import React from 'react';
import Canvas3d from '../Canvas3d';
import Renderer from '../Renderer/Renderer';
import type { OutputPortInterface } from '../Renderer/ShaderBuilder/Types';
import type { GraphInterface } from '../State/GraphInterface';
import Modeler from '../State/Modeler';
import createPreviewPlane from './createPreviewPlane';
import styles from './Node.module.scss';

async function createModeler() {
  const renderer = await Renderer.create(false);
  renderer.renderWithoutCanvas = false;
  renderer.camera.rotateX = 0;
  renderer.camera.offset = 1.4;

  const modeler = new Modeler(renderer);
  await modeler.assignModel(await createPreviewPlane());
  return modeler;
}

let modelerRequest: Promise<Modeler> | undefined;

type Props = {
  graph: GraphInterface;
  port: OutputPortInterface;
  revision: number;
};

const InlinePreview: React.FC<Props> = ({ graph, port, revision }) => {
  const [renderer, setRenderer] = React.useState<Renderer>();
  const [error, setError] = React.useState<string>();

  React.useEffect(() => {
    let active = true;
    const isCurrent = () => active && graph.previewOutput === port && graph.inlinePreviewRevision === revision;
    setError(undefined);

    modelerRequest ??= createModeler().catch((reason: unknown) => {
      modelerRequest = undefined;
      throw reason;
    });

    void Promise.all([modelerRequest, graph.generateInlinePreviewMaterial(port)])
      .then(([modeler, material]) => {
        if (isCurrent()) {
          modeler.applyMaterial(material);
          // Wait for the real material before mounting the WebGPU canvas.
          setRenderer(modeler.renderer);
        }
      })
      .catch((reason: unknown) => {
        if (isCurrent()) {
          setError(reason instanceof Error ? reason.message : 'Could not render the selected output.');
        }
      });

    return () => { active = false; };
  }, [graph, port, revision]);

  return (
    <div className={styles.inlinePreview} aria-label={`Inline preview of ${port.name}`} role="region">
      {renderer && <Canvas3d renderer={renderer} />}
      {error
        ? <div className={styles.inlinePreviewStatus} role="alert">Preview unavailable. {error}</div>
        : !renderer && <div className={styles.inlinePreviewStatus} role="status">Loading preview…</div>}
    </div>
  );
};

export default InlinePreview;
