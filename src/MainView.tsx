import React from 'react';
import styles from './MainView.module.scss';
import Canvas3d from './Canvas3d';
import LightBillboards from './Scene/LightBillboards';
import { outsideShadowRangeColor, shadowCascadeColors } from './Renderer/DirectionalShadowCascades';
import useViewportDrag from './Scene/useViewportDrag';
import { useStores } from './State/store';
import Inspector from './Inspector/Inspector';
import Project from './Project/Project';
import ShaderEditor from './ShaderEditor/ShaderEditor';
import { observer } from 'mobx-react-lite';
import Scene from './Scene/Scene';
import Navbar from 'react-bootstrap/Navbar';
import Nav from 'react-bootstrap/Nav';
import NavDropdown from 'react-bootstrap/NavDropdown';
import Modal from 'react-bootstrap/Modal';
import OpenProjectDialog from './OpenProjectDialog';
import { Button, Container } from 'react-bootstrap';
import { mat4, vec4, type Mat4 } from 'wgpu-matrix';
import { PauseIcon, PlayIcon, SkipBack } from 'lucide-react';

const MainView: React.FC = observer(() => {
  const store = useStores();
  const { mainView, scene, project, graph } = store;

  const [showDialog, setShowDialog] = React.useState(false);
  const [showShadowCascades, setShowShadowCascades] = React.useState(false);
  const [fitShadowCascades, setFitShadowCascades] = React.useState(true);
  React.useLayoutEffect(() => {
    mainView.fitShadowCascadesToView = fitShadowCascades;
  }, [mainView, fitShadowCascades]);
  React.useLayoutEffect(() => {
    mainView.showShadowCascades = showShadowCascades;
    return () => { mainView.showShadowCascades = false; };
  }, [mainView, showShadowCascades]);

  const [floorCastShadows, setFloorCastShadows] = React.useState(
    () => localStorage.getItem('floorCastShadows') !== 'false',
  );
  React.useLayoutEffect(() => {
    mainView.setFloorCastShadows(floorCastShadows);
    localStorage.setItem('floorCastShadows', String(floorCastShadows));
  }, [mainView, floorCastShadows]);

  const dialogRequestedSwitch = React.useRef(false);
  const viewProjection = React.useRef<Mat4>();
  const meshDrag = useViewportDrag(scene, !graph);

  const selectedRenderNode = scene?.selectedNode?.renderNode;
  React.useLayoutEffect(() => {
    mainView.setOutlineMesh(graph ? null : selectedRenderNode ?? null);
    return () => { mainView.setOutlineMesh(null); };
  }, [mainView, graph, selectedRenderNode]);

  React.useLayoutEffect(() => {
    viewProjection.current = undefined;
    if (scene && !graph) {
      return mainView.addFrameListener((matrix) => { viewProjection.current = matrix; });
    }
  }, [mainView, scene, graph]);

  const handleViewportPointerDown: React.PointerEventHandler<HTMLCanvasElement> = (event) => {
    if (!scene?.root || !viewProjection.current || event.button !== 0 || meshDrag.isDragging()) {
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) {
      return;
    }
    const x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
    const y = 1 - (event.clientY - bounds.top) / bounds.height * 2;
    const inverse = mat4.inverse(viewProjection.current);
    const near = vec4.transformMat4(vec4.create(x, y, 0, 1), inverse);
    const far = vec4.transformMat4(vec4.create(x, y, 1, 1), inverse);
    if (!near[3] || !far[3]) {
      return;
    }
    const origin = vec4.divScalar(near, near[3]);
    const ray = vec4.subtract(vec4.divScalar(far, far[3]), origin);
    const hit = scene.root.renderNode.modelHitTest(origin, ray);
    if (hit && hit.t <= 1) {
      const pending = [scene.root];
      for (let node = pending.pop(); node; node = pending.pop()) {
        if (node.renderNode === hit.node) {
          scene.setSelected(node);
          meshDrag.startDrag(event, event.currentTarget, node, viewProjection.current, hit.point, 3);
          return;
        }
        pending.push(...node.children);
      }
    }
    scene.setSelected(null);
  };

  React.useEffect(() => {
    if (!scene || graph || showDialog) {
      return;
    }
    const handleHistoryKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) {
        return;
      }
      const target = event.target;
      if (target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input, textarea, select, [role="dialog"]'))) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        void scene.stepSceneHistory(event.shiftKey ? 'redo' : 'undo');
      }
    };
    window.addEventListener('keydown', handleHistoryKey);
    return () => window.removeEventListener('keydown', handleHistoryKey);
  }, [scene, graph, showDialog]);

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (event) => {
    if (meshDrag.isDragging()) {
      event.stopPropagation();
      return;
    }
    if (event.ctrlKey) {
      mainView?.camera.changeOffset(event.deltaY * 0.01);
    }
    else {
      mainView?.camera.changeRotation(event.deltaX * 0.2, event.deltaY * 0.2)
    }

    event.stopPropagation();
  }

  const handleNewClick = () => {
    void store.createProject();
  }

  const handleOpenClick = () => {
    store.clearProjectError();
    setShowDialog(true);
  }

  const handleHideDialog = () => {
    if (dialogRequestedSwitch.current) {
      store.cancelProjectSwitch();
      dialogRequestedSwitch.current = false;
    }
    store.clearProjectError();
    setShowDialog(false);
  }

  const handleSelect = async (id: number) => {
    dialogRequestedSwitch.current = true;
    if (await store.openProject(id)) {
      dialogRequestedSwitch.current = false;
      setShowDialog(false);
    }
  }

  const handlePlayClick = () => {
    store.mainView.clock.togglePlay()
  }

  const handleRestartClick = () => {
    store.mainView.clock.restart()
  }

  const handleRateChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    store.mainView.clock.rate = parseFloat(event.target.value)
  }

  return (
    <>
      <div className={graph ? `${styles.main} ${styles.mainHidden}` : styles.main}>
        <Navbar className={styles.menubar}>
          <Container fluid>
            <Nav>
              <NavDropdown title="Project">
                <NavDropdown.Item eventKey="New" onClick={handleNewClick}>New</NavDropdown.Item>
                <NavDropdown.Item eventKey="Open" onClick={handleOpenClick}>Open</NavDropdown.Item>
              </NavDropdown>
              <NavDropdown title="View">
                <div className="dropdown-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={floorCastShadows}
                      onChange={(event) => setFloorCastShadows(event.target.checked)}
                    />{' '}
                    Floor Casts Shadows
                  </label>
                </div>
                <div className="dropdown-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={showShadowCascades}
                      onChange={(event) => setShowShadowCascades(event.target.checked)}
                    />{' '}
                    Shadow Cascades
                  </label>
                </div>
                <div className="dropdown-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={fitShadowCascades}
                      onChange={(event) => setFitShadowCascades(event.target.checked)}
                    />{' '}
                    Fit Shadow Cascades to View
                  </label>
                </div>
              </NavDropdown>
            </Nav>
            <div>
              <Button
                  className={styles.button}
                  variant="secondary"
                  onClick={handleRestartClick}
                >
                <SkipBack strokeWidth={1.25} />
              </Button>
              <Button
                className={styles.button}
                variant="secondary"
                onClick={handlePlayClick}
              >
                {
                  store.mainView.clock.paused
                    ? <PlayIcon strokeWidth={1.25} />
                    : <PauseIcon strokeWidth={1.25} />
                }
              </Button>
              <select value={store.mainView.clock.rate} onChange={handleRateChange}>
                <option value="1.25">1.25</option>
                <option value="1">1.0</option>
                <option value="0.75">0.75</option>
                <option value="0.5">0.5</option>
                <option value="0.25">0.25</option>
                <option value="0.125">0.125</option>
              </select>
            </div>
          </Container>
        </Navbar>
        {!graph && (
          <Canvas3d
            renderer={mainView}
            onWheel={handleWheel}
            pointerHandlers={{ ...meshDrag.pointerHandlers, onPointerDown: handleViewportPointerDown }}
          >
            {scene && <LightBillboards renderer={mainView} scene={scene} />}
            {showShadowCascades && (
              <ul className={styles.cascadeLegend} aria-label="Shadow cascade colors">
                {[...shadowCascadeColors, outsideShadowRangeColor].map((color, index) => (
                  <li key={index}>
                    <span aria-hidden="true" style={{ backgroundColor: `color(display-p3 ${color.join(' ')})` }} />
                    {index < shadowCascadeColors.length ? `Cascade ${index + 1}` : 'No cascade'}
                  </li>
                ))}
              </ul>
            )}
          </Canvas3d>
        )}
        <Scene className={styles.scene} scene={scene} />
        <Inspector selectedItem={project.selectedItem} selectedNode={scene?.selectedNode} />
        <Project className={styles.project} project={project} />
      </div>
      {graph && <ShaderEditor graph={graph} onHide={(discard) => store.closeShader(graph, discard)} />}
      <OpenProjectDialog
        show={showDialog}
        onHide={handleHideDialog}
        onSelect={handleSelect}
        switching={store.projectLoading}
        error={store.projectError}
      />
      <Modal show={!showDialog && store.projectError !== null} onHide={() => store.clearProjectError()}>
        <Modal.Header closeButton>
          <Modal.Title>Project error</Modal.Title>
        </Modal.Header>
        <Modal.Body>{store.projectError}</Modal.Body>
      </Modal>
    </>
  )
})

export default MainView;
