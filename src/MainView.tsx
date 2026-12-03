import React from 'react';
import styles from './MainView.module.scss';
import Canvas3d from './Canvas3d';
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
import { runInAction } from 'mobx';
import { Button, Container } from 'react-bootstrap';
import { PauseIcon, PlayIcon, SkipBack } from 'lucide-react';

const MainView: React.FC = observer(() => {
  const store = useStores();
  const { mainView, scene, project } = store;

  const [showDialog, setShowDialog] = React.useState(false);
  const dialogRequestedSwitch = React.useRef(false);

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (event) => {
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

  const handleShaderHide = () => {
    runInAction(() => {
      store.graph = null;
    })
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
        {
          store.graph
          ? <ShaderEditor graph={store.graph} onHide={handleShaderHide} />
          : (
            <>
              <div className={styles.main}>
                <Navbar className={styles.menubar}>
                  <Container fluid>
                    <Nav>
                      <NavDropdown title="Project">
                        <NavDropdown.Item eventKey="New" onClick={handleNewClick}>New</NavDropdown.Item>
                        <NavDropdown.Item eventKey="Open" onClick={handleOpenClick}>Open</NavDropdown.Item>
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
                <Canvas3d renderer={mainView} onWheel={handleWheel} />
                <Scene className={styles.scene} scene={scene} />
                <Inspector selectedItem={project.selectedItem} selectedNode={scene?.selectedNode} />
                <Project className={styles.project} project={project} />
              </div>
            </>
          )
        }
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
