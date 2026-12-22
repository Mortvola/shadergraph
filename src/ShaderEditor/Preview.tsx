import React from 'react';
import { observer } from 'mobx-react-lite';
import RenderNode from '../Renderer/Drawables/SceneNodes/RenderNode';
import Light from '../Renderer/Drawables/Light';
import LightProps from '../Renderer/Properties/LightProps';
import Canvas3d from '../Canvas3d';
import styles from './Preview.module.scss';
import Draggable from './Draggable';
import { useStores } from '../State/store';
import createPreviewPlane from './createPreviewPlane';
import { isModelItem, ProjectItemType } from '../Project/Types/types';
import type { GraphInterface } from '../State/GraphInterface';
import type { RenderNodeInterface } from '../Renderer/Types';
import type { ShaderPreviewChannel } from '../Renderer/ShaderBuilder/Types';

const Preview: React.FC<{ graph: GraphInterface }> = observer(({ graph }) => {
  const store = useStores();
  const { project, shaderPreview, previewModeler } = store;
  // The preview has no scene lights. Direct-only PBR needs a light to be visible.
  const pbr = graph.graph.getDisplayNode()?.model === 'pbr';
  const [previewLight, setPreviewLight] = React.useState(true);
  React.useLayoutEffect(() => {
    if (!pbr || !previewLight) return;
    const key = new RenderNode();
    const props = new LightProps({
      lightType: 'directional', color: [1, 1, 1, 1], castShadows: false,
      constant: 1, linear: 0, quadratic: 0,
    });
    key.rotate(-0.25, -0.35, 0);
    key.addComponent(new Light(props.runtime));
    shaderPreview.addSceneNode(key);
    return () => shaderPreview.removeSceneNode(key);
  }, [pbr, previewLight, shaderPreview]);

  const [checkerboard, setCheckerboard] = React.useState(false);
  const [modelId, setModelId] = React.useState(-1);
  const [model, setModel] = React.useState<RenderNodeInterface | null>(null);
  const [modelError, setModelError] = React.useState<string | null>(null);
  const [loadingModel, setLoadingModel] = React.useState(true);

  type SizeInfo = { x: number, y: number, width: number, height: number };

  const [position, setPosition] = React.useState<SizeInfo>({ x: 100, y: 100, width: 200, height: 200});

  const handlePositionChange = (deltaX: number, deltaY: number) => {
    setPosition((prev) => ({ x: prev.x + deltaX, y: prev.y + deltaY, width: prev.width, height: prev.height }));
  }

  const handleResize = (x: number, y: number, width: number, height: number) => {
    setPosition({ x, y, width, height });
  }

  React.useEffect(() => {
    const positionItem = localStorage.getItem('preview')

    if (positionItem) {
      const pos = JSON.parse(positionItem);
      setPosition(pos);
    }

  }, []);

  React.useEffect(() => {
    const timer  = setInterval(() => {
      localStorage.setItem('preview', JSON.stringify(position))
    }, 5000)

    return () => {
      clearInterval(timer);
    }
  }, [position]);

  React.useEffect(() => {
    let active = true;
    setLoadingModel(true);
    setModelError(null);

    const loadModel = async () => {
      try {
        let nextModel: RenderNodeInterface | undefined;
        if (modelId === -1) {
          nextModel = await createPreviewPlane();
        }
        else {
          const item = project.getItemByItemId(modelId, ProjectItemType.Model);
          if (isModelItem(item)) {
            nextModel = await store.getModel(item);
          }
        }

        if (active) {
          if (!nextModel) {
            throw new Error('Could not load the selected preview model.');
          }
          await previewModeler.assignModel(nextModel);
          if (active) {
            setModel(nextModel);
          }
        }
      }
      catch (error) {
        if (active) {
          setModelError(error instanceof Error ? error.message : 'Could not load the preview model.');
        }
      }
      finally {
        if (active) {
          setLoadingModel(false);
        }
      }
    };

    void loadModel();
    return () => { active = false; };
  }, [modelId, previewModeler, project, store]);

  React.useEffect(() => {
    if (model) {
      void graph.applyMaterial();
    }
  }, [graph, model]);

  React.useLayoutEffect(() => {
    shaderPreview.previewCheckerboard = checkerboard;
    return () => { shaderPreview.previewCheckerboard = false; };
  }, [checkerboard, shaderPreview]);

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (event) => {
    if (event.ctrlKey) {
      shaderPreview?.camera.changeOffset(event.deltaY * 0.01);
    }
    else {
      shaderPreview?.camera.changeRotation(event.deltaX * 0.2, event.deltaY * 0.2)
    }

    event.stopPropagation();
  }

  // WebKit can leave the preview blank if it draws the temporary material first.
  const canDraw = !loadingModel && model !== null && graph.previewMaterialModel === model;

  return (
    <Draggable onPositionChange={handlePositionChange} position={position} onResize={handleResize} resizable >
      <div className={styles.preview} onWheel={handleWheel}>
        <div className={styles.header}>
          <div>Preview</div>
          <select
            aria-label="Preview model"
            value={modelId}
            onChange={(event) => setModelId(Number(event.target.value))}
          >
            <option key={-1} value={-1}>{'Plane'}</option>
            {
              store.project.getAllItemsOfType('model').map((m) => (
                <option key={m.id} value={m.itemId ?? -1}>{m.name}</option>
              ))
            }
          </select>
          <div className={styles.channelControls}>
            <select
              aria-label="Preview channels"
              value={graph.previewChannel}
              onPointerDown={(event) => event.stopPropagation()}
              onChange={(event) => graph.setPreviewChannel(event.target.value as ShaderPreviewChannel)}
            >
              <option value="composited">Composited</option>
              <option value="rgb">RGB</option>
              <option value="alpha">Alpha</option>
            </select>
            <label onPointerDown={(event) => event.stopPropagation()}>
              <input
                type="checkbox"
                checked={checkerboard}
                onChange={(event) => setCheckerboard(event.target.checked)}
              />
              Checkerboard
            </label>
            {pbr && (
              <label onPointerDown={(event) => event.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={previewLight}
                  onChange={(event) => setPreviewLight(event.target.checked)}
                />
                Preview Light
              </label>
            )}
          </div>
        </div>
        <div className={styles.content}>
          {canDraw && <Canvas3d renderer={shaderPreview} />}
          {loadingModel && <span className={styles.status} role="status">Loading preview model…</span>}
          {!loadingModel && !modelError && graph.previewCompiling && (
            <span className={styles.status} role="status">Compiling shader preview…</span>
          )}
          {modelError && <span className={styles.status} role="alert">{modelError}</span>}
        </div>
      </div>
    </Draggable>
  )
});

export default Preview;

