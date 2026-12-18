import React from 'react';
import { observer } from 'mobx-react-lite';
import styles from './Node.module.scss';
import NodeInputPort from './NodeInputPort';
import NodeOutputPort from './NodeOutputPort';
import type { GraphNodeInterface} from '../Renderer/ShaderBuilder/Types';
import { isDisplaySettings, isPropertyNode, isValueNode } from '../Renderer/ShaderBuilder/Types';
import Draggable from './Draggable';
import ValueInput from './Properties/ValueInput';
import SimpleFloat from './SimpleValues/SimpleFloat';
import Modal from '../Widgets/Modal';
import SampleTextureSettings from './SampleTextureSettings';
import type SampleTexture from '../Renderer/ShaderBuilder/Nodes/SampleTexture';
import type { GraphInterface } from '../State/GraphInterface';
import { SettingsIcon } from 'lucide-react';
import type Display from '../Renderer/ShaderBuilder/Nodes/Display';
import DisplaySettings from './DisplaySettings';
import { getNodeDescription } from './NodeDescriptions';
import NodeHelp from './NodeHelp';
import InlinePreview from './InlinePreview';

type PropsType = {
  graph: GraphInterface,
  node: GraphNodeInterface,
  style?: React.CSSProperties,
  translate?: { x: number, y: number },
  scale?: number,
  origin?: { x: number, y: number },
}

const Node: React.FC<PropsType> = observer(({
  graph,
  node,
  style,
  translate = { x: 0, y: 0},
  scale = 1,
  origin = { x: 0, y: 0},
}) => {
  const handlePointerDown: React.PointerEventHandler<HTMLDivElement> = (_event) => {
    graph.selectNode(node)
  }

  const handlePositionChange = (deltaX: number, deltaY: number) => {
    graph?.changeNodePosition(node, deltaX, deltaY);
  }

  const handlePointerDown2: React.PointerEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation();
  }

  const handleValueChange = () => {
    graph.changed = true;
    void graph.applyMaterial();
  }

  const [showSettings, setShowSettings] = React.useState<{ right: number, top: number } | null>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null)

  const handleSettingsClick = () => {
    const element = buttonRef.current

    if (element) {
      const rect = element.getBoundingClientRect()


      setShowSettings({
        right: rect.right - translate.x,
        top: rect.bottom - translate.y,
      });
    }
  }

  const handleSettingsHide = () => {
    setShowSettings(null);
  }

  const renderNode = () => {
    if (isPropertyNode(node)) {
      return (
        <>
          <div className={styles.property}>
            <div>{node.getName()}</div>
            {
              node.outputPort.map((p) => (
                <NodeOutputPort
                  graph={graph}
                  key={p.name}
                  port={p}
                  hideName
                  translate={translate}
                  scale={scale}
                  origin={origin}
                />
              ))
            }
          </div>
        </>
      )
    }

    const description = getNodeDescription(node.type);
    const title = (
      <div className={styles.title}>
        <div>{node.getName()}</div>
        <div className={styles.titleActions} onPointerDown={handlePointerDown2}>
          {description && <NodeHelp name={node.getName()} description={description} />}
          {
            node.settings
              ? (
                <button
                  type="button"
                  className={styles.helpButton}
                  ref={buttonRef}
                  aria-label={`${node.getName()} settings`}
                  aria-expanded={showSettings !== null}
                  onClick={handleSettingsClick}
                >
                  <SettingsIcon aria-hidden="true" />
                </button>
              )
              : null
          }
        </div>
      </div>
    );

    const inlineValue = isValueNode(node) && node.inputPorts.length === 0 ? node.value : null;

    return (
      <>
        {title}
        <div className={styles.body}>
          <div className={styles.inputports}>
            {inlineValue && (
              inlineValue.dataType === 'float'
                ? <SimpleFloat value={inlineValue} onChange={handleValueChange} />
                : <ValueInput value={inlineValue} onChange={handleValueChange} />
            )}
            {
              node.inputPorts.filter(p => p.active).map((p) => (
                <NodeInputPort
                  graph={graph}
                  key={p.name}
                  port={p}
                  translate={translate}
                  scale={scale}
                  origin={origin}
                />
              ))
            }
          </div>
          <div className={styles.outputports}>
            {
              node.outputPort.map((p) => (
                <NodeOutputPort
                  graph={graph}
                  key={p.name}
                  port={p}
                  hideName={inlineValue !== null}
                  translate={translate}
                  scale={scale}
                  origin={origin}
                />
              ))
            }
          </div>
        </div>
      </>
    )
  }

  const preview = graph.getPreviewOutput(node);

  return (
    <Draggable
      position={{ x: node.position!.x, y: node.position!.y }}
      onPositionChange={handlePositionChange}
      style={style}
      translate={translate}
      scale={scale}
      origin={origin}
    >
      <div
        className={`${styles.node} ${node === graph.selectedNode ? styles.selected : ''}`}
        onPointerDown={handlePointerDown}
      >
        {renderNode()}
        {preview && (
          <InlinePreview graph={graph} port={preview} revision={graph.inlinePreviewRevision} />
        )}
        <Modal show={showSettings !== null} onHide={handleSettingsHide}>
          {
            isDisplaySettings(node.settings)
              ? (
                <DisplaySettings
                  node={node as Display}
                  style={{
                    left: showSettings?.right,
                    top: showSettings?.top,
                    transform: `translate(calc(-100% + ${translate.x}px), ${translate.y}px)`,
                  }}
                />
              )
              : (
                <SampleTextureSettings
                  node={node as SampleTexture}
                  onChange={() => {
                    graph.changed = true;
                    graph.refreshInlinePreview();
                  }}
                  style={{
                    left: showSettings?.right,
                    top: showSettings?.top,
                    transform: `translate(calc(-100% + ${translate.x}px), ${translate.y}px)`,
                  }}
                />
              )
          }
        </Modal>
      </div>
    </Draggable>
  );
})

export default Node;
