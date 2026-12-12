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

type Props = {
  graph: GraphInterface;
  port: OutputPortInterface;
  revision: number;
};

const InlinePreview: React.FC<Props> = ({ graph, port, revision }) => {
  const container = React.useRef<HTMLDivElement>(null);
  const modelerRequest = React.useRef<Promise<Modeler>>();
  const applied = React.useRef<{ port: OutputPortInterface; revision: number }>();
  const [visible, setVisible] = React.useState(false);
  const [ready, setReady] = React.useState<{ renderer: Renderer; port: OutputPortInterface }>();
  const [error, setError] = React.useState<{ port: OutputPortInterface; message: string }>();

  React.useEffect(() => {
    const element = container.current;
    if (!element) {
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    if (!visible || (applied.current?.port === port && applied.current.revision === revision)) {
      return;
    }
    let active = true;
    const isCurrent = () =>
      active && graph.getPreviewOutput(port.node) === port && graph.inlinePreviewRevision === revision;
    setError(undefined);

    modelerRequest.current ??= createModeler().catch((reason: unknown) => {
      modelerRequest.current = undefined;
      throw reason;
    });

    void Promise.all([modelerRequest.current, graph.generateInlinePreviewMaterial(port)])
      .then(([modeler, material]) => {
        if (isCurrent()) {
          modeler.applyMaterial(material);
          applied.current = { port, revision };
          // Wait for the selected material before mounting the WebGPU canvas.
          setReady({ port, renderer: modeler.renderer });
        }
      })
      .catch((reason: unknown) => {
        if (isCurrent()) {
          setError({ port, message: reason instanceof Error ? reason.message : 'Could not render the selected output.' });
        }
      });

    return () => { active = false; };
  }, [graph, port, revision, visible]);

  const renderer = ready?.port === port ? ready.renderer : undefined;
  const message = error?.port === port ? error.message : undefined;
  return (
    <div
      ref={container}
      className={styles.inlinePreview}
      aria-label={`Inline preview of ${port.node.getName() || 'Value'}.${port.name}`}
      role="region"
    >
      {visible && renderer && <Canvas3d renderer={renderer} />}
      {visible && (message
        ? <div className={styles.inlinePreviewStatus} role="alert">Preview unavailable. {message}</div>
        : !renderer && <div className={styles.inlinePreviewStatus} role="status">Loading preview…</div>)}
    </div>
  );
};

export default InlinePreview;
