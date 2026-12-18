import React from 'react';
import { observer } from 'mobx-react-lite';
import { reaction } from 'mobx';
import Canvas2d from './Canvas2d';
import ContextMenu from '../ContextMenu/ContextMenu';
import Preview from './Preview';
import Controls from './Controls/Controls';
import Properties from './Properties/Properties';
import { menuItems } from './MenuItems';
import Http from '../Http/src';
import Graph from './Graph';
import Toolbar from './Toolbar';
import toolbarStyles from './Toolbar.module.scss';
import { shaderGraphRenderer } from '../Main';
import type { GraphInterface } from '../State/GraphInterface';
import type { ShaderDescriptor } from '../Renderer/shaders/ShaderDescriptor';
import type { ProjectItemRecord } from '../State/ProjectItemRecord';
import { shaderManager } from '../Renderer/shaders/ShaderManager';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import ShaderHistory, { type EditGroup } from './ShaderHistory';
import WgslDialog from './WgslDialog';

type PropsType = {
  graph: GraphInterface,
  onHide?: (discard: boolean) => void,
}

type ShaderSnapshot = { name: string, descriptor: ShaderDescriptor };

const serializeShader = (graph: GraphInterface) =>
  JSON.stringify({ name: graph.name, descriptor: graph.graph.createShaderDescriptor(true) });

const isTextField = (target: EventTarget) =>
  target instanceof HTMLElement && (
    target.isContentEditable
    || target instanceof HTMLTextAreaElement
    || (target instanceof HTMLInputElement && ['text', 'number', 'search'].includes(target.type))
  );

const ShaderEditor: React.FC<PropsType> = observer(({
  graph,
  onHide,
}) => {
  const [initialSnapshot] = React.useState(() => serializeShader(graph));
  const savedSnapshot = React.useRef(graph.id === null ? null : initialSnapshot);
  const [history] = React.useState(() => new ShaderHistory(initialSnapshot));
  const restoring = React.useRef(false);
  const [graphRevision, setGraphRevision] = React.useState(0);
  const [historyButtons, setHistoryButtons] = React.useState({ undo: false, redo: false });
  const saveInProgress = React.useRef(false);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [showWgsl, setShowWgsl] = React.useState(false);

  const ref = React.useRef<HTMLDivElement | null>(null);

  const updateHistoryButtons = React.useCallback(() => {
    const { canUndo: undo, canRedo: redo } = history;
    setHistoryButtons((current) => current.undo === undo && current.redo === redo ? current : { undo, redo });
  }, [history]);

  React.useLayoutEffect(() => reaction(
    () => serializeShader(graph),
    (snapshot) => {
      if (!restoring.current) {
        graph.changed = snapshot !== savedSnapshot.current;
        history.record(snapshot);
        updateHistoryButtons();
      }
    },
  ), [graph, history, updateHistoryButtons]);

  const finishEdit = React.useCallback((kind?: EditGroup) => {
    history.finish(kind);
    updateHistoryButtons();
  }, [history, updateHistoryButtons]);

  React.useEffect(() => {
    const finishPointer = (event: PointerEvent) => {
      if (event.isPrimary) {
        finishEdit('pointer');
      }
    };
    const finishOnBlur = () => finishEdit();
    window.addEventListener('pointerup', finishPointer);
    window.addEventListener('pointercancel', finishPointer);
    window.addEventListener('blur', finishOnBlur);
    return () => {
      window.removeEventListener('pointerup', finishPointer);
      window.removeEventListener('pointercancel', finishPointer);
      window.removeEventListener('blur', finishOnBlur);
    };
  }, [finishEdit]);

  const restore = (direction: 'undo' | 'redo') => {
    if (saveInProgress.current) {
      return;
    }
    const snapshot = history.step(direction);
    if (snapshot !== undefined) {
      const { name, descriptor } = JSON.parse(snapshot) as ShaderSnapshot;
      restoring.current = true;
      try {
        graph.restoreSnapshot(name, descriptor);
        const restored = serializeShader(graph);
        history.setRestoredState(restored);
        graph.changed = restored !== savedSnapshot.current;
        // The graph remounts below, including any focused node control.
        ref.current?.focus({ preventScroll: true });
        setGraphRevision((revision) => revision + 1);
      } finally {
        restoring.current = false;
      }
    }
    updateHistoryButtons();
  };

  const restoreFromToolbar = (event: React.MouseEvent<HTMLButtonElement>, direction: 'undo' | 'redo') => {
    event.stopPropagation();
    restore(direction);
  };

  React.useEffect(() => {
    const element = ref.current;

    if (element) {
      element.focus();
    }
  }, []);

  const [showMenu, setShowMenu] = React.useState<[number, number] | null>(null);

  const handleContextMenu: React.MouseEventHandler = (event) => {
    if (!event.shiftKey) {
      event.preventDefault();
      setShowMenu([event.clientX, event.clientY]);
    }
  }

  const handleMenuClose = () => {
    setShowMenu(null)
  }

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (isTextField(event.target) || event.target instanceof HTMLSelectElement) {
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      restore(event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (event.code === 'Backspace' && graph.selectedNode) {
      event.preventDefault();
      graph.deleteNode(graph.selectedNode);
    }
  }

  const handleClick = () => {
    graph.selectNode(null);
  }

  const handleSave = async () => {
    if (saveInProgress.current) {
      return;
    }

    saveInProgress.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      finishEdit();
      const serialized = serializeShader(graph);
      const snapshot = JSON.parse(serialized) as ShaderSnapshot;
      let id = graph.id;

      if (id === null) {
        const response = await Http.post<ShaderSnapshot, ProjectItemRecord>('/api/shader-descriptors', snapshot);
        if (!response.ok) {
          throw new Error(await response.errorMessage('The shader save was rejected.'));
        }
        id = (await response.body()).itemId;
        if (id === null || !Number.isSafeInteger(id) || id <= 0) {
          throw new Error('The server did not return the shader ID.');
        }
        graph.id = id;
      } else {
        const response = await Http.patch<ShaderSnapshot, void>(`/api/shader-descriptors/${id}`, snapshot);
        if (!response.ok) {
          throw new Error(await response.errorMessage('The shader save was rejected.'));
        }
      }

      shaderManager.shaders.set(id, { id, ...snapshot });
      materialManager.refreshShader(id);
      savedSnapshot.current = serialized;
      graph.changed = serializeShader(graph) !== serialized;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save the shader.';
      setSaveError(message);
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  };

  const handleClose = () => {
    if (saveInProgress.current) {
      return;
    }

    const discard = serializeShader(graph) !== savedSnapshot.current;
    if (!discard || window.confirm('Discard unsaved shader edits? Choose Cancel to keep editing.')) {
      onHide?.(discard);
    }
  };

  return (
    <div
      ref={ref}
      className="shaderEditor"
      onContextMenu={handleContextMenu}
      tabIndex={0}
      onPointerDownCapture={(event) => {
        if (event.isPrimary && event.button === 0 && !isTextField(event.target)) {
          history.begin('pointer');
        }
      }}
      onLostPointerCapture={(event) => {
        if (event.isPrimary) {
          finishEdit('pointer');
        }
      }}
      onFocusCapture={(event) => {
        if (isTextField(event.target)) {
          history.begin('field');
        }
      }}
      onBlurCapture={(event) => {
        if (isTextField(event.target)) {
          finishEdit('field');
        }
      }}
      onKeyDownCapture={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && isTextField(event.target)) {
          history.begin('field');
        }
      }}
      onKeyDown={handleKeyDown}
      onClick={handleClick}
    >
      <Toolbar>
        <button type="button" disabled={saving || !historyButtons.undo} onClick={(event) => restoreFromToolbar(event, 'undo')}>
          Undo
        </button>
        <button type="button" disabled={saving || !historyButtons.redo} onClick={(event) => restoreFromToolbar(event, 'redo')}>
          Redo
        </button>
        <button type="button" disabled={saving} onClick={handleSave}>{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" disabled={saving} onClick={handleClose}>Close</button>
        <button type="button" onClick={() => setShowWgsl(true)}>View WGSL</button>
        {saveError && <span role="alert">Shader changes not saved. {saveError}</span>}
        {graph.connectionError && <span role="alert">{graph.connectionError}</span>}
        {graph.previewError && (
          <span className={toolbarStyles.previewError} role="alert">
            Shader preview unavailable. {graph.previewError}
          </span>
        )}
      </Toolbar>
      <Canvas2d renderer2d={shaderGraphRenderer}/>
      <Graph key={graphRevision} />
      <Preview graph={graph} />
      <Controls />
      <Properties graph={graph} />
      {showWgsl && <WgslDialog graph={graph} onHide={() => setShowWgsl(false)} />}
      {
        showMenu
          ? <ContextMenu menuItems={menuItems} x={showMenu[0]} y={showMenu[1]} onClose={handleMenuClose} />
          : null
      }
    </div>
  )
})

export default ShaderEditor;
