import React from 'react';
import { observer } from 'mobx-react-lite';
import Modal from 'react-bootstrap/Modal';
import { DrawableType } from '../Renderer/Drawables/DrawableInterface';
import ShaderGraph from '../Renderer/ShaderBuilder/ShaderGraph';
import type { GraphInterface } from '../State/GraphInterface';
import styles from './WgslDialog.module.scss';

type Props = {
  graph: GraphInterface;
  onHide: () => void;
};

const WgslDialog: React.FC<Props> = observer(({ graph, onHide }) => {
  const [view, setView] = React.useState<'preview' | 'runtime'>('preview');
  const [drawableType, setDrawableType] = React.useState(DrawableType.Mesh);
  const [selectedLine, setSelectedLine] = React.useState<number>();
  const [copyStatus, setCopyStatus] = React.useState('');
  const codeRef = React.useRef<HTMLElement>(null);

  const runtime = React.useMemo(() => {
    if (view !== 'runtime') {
      return null;
    }
    try {
      const descriptor = JSON.parse(JSON.stringify(graph.graph.createShaderDescriptor(true)));
      const runtimeGraph = new ShaderGraph(descriptor);
      const [code] = runtimeGraph.generateShaderCode(drawableType, []);
      return { code };
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Could not generate runtime WGSL.' };
    }
  }, [drawableType, graph, view]);

  const source = view === 'preview' ? graph.previewSource : null;
  const code = source?.code ?? runtime?.code;
  const error = view === 'preview' ? graph.previewError : runtime?.error;
  const lines = React.useMemo(() => code?.split('\n') ?? [], [code]);

  React.useEffect(() => {
    setSelectedLine(undefined);
    setCopyStatus('');
  }, [code, view]);

  const copy = async () => {
    if (code === undefined) {
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      setCopyStatus('Copied WGSL.');
    } catch {
      setCopyStatus('Could not copy automatically. You can select and copy the code.');
    }
  };

  const jumpToLine = (line: number) => {
    setSelectedLine(line);
    codeRef.current?.children.item(line - 1)?.scrollIntoView({ block: 'center', inline: 'nearest' });
  };

  return (
    <Modal show onHide={onHide} size="xl" aria-labelledby="wgsl-dialog-title">
      <Modal.Header closeButton>
        <Modal.Title id="wgsl-dialog-title">Generated WGSL</Modal.Title>
      </Modal.Header>
      <Modal.Body
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') {
            event.stopPropagation();
          }
        }}
      >
        <div className={styles.controls}>
          <select aria-label="WGSL view" value={view} onChange={(event) => setView(event.target.value === 'runtime' ? 'runtime' : 'preview')}>
            <option value="preview">Preview WGSL</option>
            <option value="runtime">Runtime WGSL</option>
          </select>
          {view === 'runtime' && (
            <select
              aria-label="Runtime drawable"
              value={drawableType}
              onChange={(event) => setDrawableType(event.target.value as DrawableType)}
            >
              <option value={DrawableType.Mesh}>Mesh</option>
              <option value={DrawableType.Billboard}>Billboard</option>
              <option value={DrawableType.Mesh2D}>2D mesh</option>
            </select>
          )}
          <button type="button" disabled={code === undefined} onClick={() => void copy()}>Copy WGSL</button>
          <span role="status">{copyStatus}</span>
        </div>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {source && source.diagnostics.length > 0 && (
          <ul className={styles.diagnostics} aria-label="WebGPU compiler messages">
            {source.diagnostics.map((message, index) => (
              <li key={index}>
                {message.lineNum > 0 && message.lineNum <= lines.length && (
                  <button type="button" onClick={() => jumpToLine(message.lineNum)}>
                    Line {message.lineNum}, column {message.linePos}
                  </button>
                )}{' '}
                {message.type}: {message.message}
              </li>
            ))}
          </ul>
        )}
        {lines.length > 0 ? (
          <pre className={styles.source} aria-label="WGSL source" tabIndex={0}>
            <code ref={codeRef}>
              {lines.map((line, index) => (
                <span
                  key={index}
                  data-line={index + 1}
                  className={selectedLine === index + 1 ? styles.selectedLine : undefined}
                >
                  {line}
                </span>
              ))}
            </code>
          </pre>
        ) : <p>{view === 'preview' && graph.previewCompiling ? 'Generating preview WGSL…' : 'No WGSL available.'}</p>}
      </Modal.Body>
    </Modal>
  );
});

export default WgslDialog;
