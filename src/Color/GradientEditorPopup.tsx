import React from 'react';
import { createPortal } from 'react-dom';
import styles from './ColorPicker.module.scss';
import GradientKeys from './GradientKeys';
import ColorPicker from './ColorPicker';
import NumberInput from '../Inspector/NumberInput';
import { getGradientCss } from './Color';
import { observer } from 'mobx-react-lite';
import type { GradientHistory } from './GradientEditor';
import type Gradient from '../Renderer/ParticleSystem/Gradient';

type PropsType = {
  value: Gradient,
  history?: GradientHistory,
  onClose: () => void,
  rect: DOMRect,
}

const GradientEditorPopup: React.FC<PropsType> = observer(({
  value,
  history,
  onClose,
  rect,
}) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const [wrapperBounds, setWrapperBounds] = React.useState<DOMRect>();
  const [selectedAlphaId, setSelectedAlphaId] = React.useState<number>();
  const [selectedColorId, setSelectedColorId] = React.useState<number>();
  const dragging = React.useRef(false);
  const alphaKey = value.alphaKeys.find(({ id }) => id === selectedAlphaId);
  const colorKey = value.colorKeys.find(({ id }) => id === selectedColorId);
  const locked = history?.locked;
  const gradient = getGradientCss(value.colorKeys, value.alphaKeys);

  React.useEffect(() => {
    if (ref.current) {
      setWrapperBounds(ref.current.getBoundingClientRect());
    }
  }, []);

  const edit = <T,>(mutation: () => T, grouping: 'typing' | 'gesture' | 'discrete') =>
    history ? history.edit(mutation, grouping) : mutation();

  const beginGesture = () => {
    history?.finish();
    dragging.current = true;
  };

  const endGesture = () => {
    dragging.current = false;
    history?.finish();
  };

  const selectAlpha = (id: number) => {
    setSelectedAlphaId(id);
    setSelectedColorId(undefined);
  };

  const selectColor = (id: number) => {
    setSelectedColorId(id);
    setSelectedAlphaId(undefined);
  };

  const handleAddAlphaKey = (position: number) => {
    const key = edit(() => value.addAlphaKey(position, true), 'discrete');
    if (key) {
      selectAlpha(key.id);
    }
  };

  const handleAddColorKey = (position: number) => {
    const key = edit(() => value.addColorKey(position, true), 'discrete');
    if (key) {
      selectColor(key.id);
    }
  };

  const handleAlphaChange = (alpha: number) => {
    if (alphaKey) {
      edit(() => value.alphaChange(alphaKey.id, alpha, true), 'typing');
    }
  };

  const handleColorChange = (color: number[]) => {
    if (colorKey) {
      edit(() => value.colorChange(colorKey.id, [...color], true), dragging.current ? 'gesture' : 'typing');
    }
  };

  const handleMoveAlphaKey = (id: number, position: number) => {
    edit(() => value.moveAlphaKey(id, position, true), dragging.current ? 'gesture' : 'typing');
  };

  const handleMoveColorKey = (id: number, position: number) => {
    edit(() => value.moveColorKey(id, position, true), dragging.current ? 'gesture' : 'typing');
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation();
    if (history && !event.defaultPrevented && !event.nativeEvent.isComposing && !event.altKey
      && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      history.step(event.shiftKey ? 'redo' : 'undo');
    } else if (event.code === 'Backspace' || event.code === 'Delete') {
      if (alphaKey && !locked) {
        edit(() => value.deleteAlphaKey(alphaKey.id, true), 'discrete');
        setSelectedAlphaId(undefined);
        if (history) {
          event.currentTarget.focus({ preventScroll: true });
        }
      } else if (colorKey && !locked) {
        edit(() => value.deleteColorKey(colorKey.id, true), 'discrete');
        setSelectedColorId(undefined);
        if (history) {
          event.currentTarget.focus({ preventScroll: true });
        }
      }
    }
  };

  const handlePositionChange = (position: number) => {
    if (alphaKey) {
      handleMoveAlphaKey(alphaKey.id, position);
    } else if (colorKey) {
      handleMoveColorKey(colorKey.id, position);
    }
  };

  return (
    createPortal(
      <div
        ref={ref}
        className={styles.wrapper}
        onClick={onClose}
      >
        {
          wrapperBounds
            ? (
              <div
                className={styles.gradientPopup}
                style={{ left: rect.left, bottom: wrapperBounds!.bottom - rect.top }}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={handleKeyDown}
                tabIndex={history ? -1 : undefined}
              >
                <GradientKeys
                  keys={value.alphaKeys}
                  onKeyClick={selectAlpha}
                  onAddKey={handleAddAlphaKey}
                  onMove={handleMoveAlphaKey}
                  onGestureStart={history ? beginGesture : undefined}
                  onGestureEnd={history ? endGesture : undefined}
                  disabled={locked}
                  selected={selectedAlphaId}
                />
                <div className={`${styles.gradientGraph}  ${styles.checkerboard}`}>
                  <div style={{ background: `linear-gradient(90deg, ${gradient})`}} />
                </div>
                <GradientKeys
                  keys={value.colorKeys}
                  onKeyClick={selectColor}
                  onAddKey={handleAddColorKey}
                  onMove={handleMoveColorKey}
                  onGestureStart={history ? beginGesture : undefined}
                  onGestureEnd={history ? endGesture : undefined}
                  disabled={locked}
                  selected={selectedColorId}
                />
                <div className={styles.gradientControls}>
                  {
                    alphaKey
                      ? (
                        <>
                          <label>
                            Position:
                            <NumberInput value={alphaKey.position} onChange={handlePositionChange}
                              onEditEnd={history?.finish} readOnly={locked} />
                          </label>
                          <label>
                            Alpha:
                            <NumberInput value={Math.round(alphaKey.value * 255)} onChange={handleAlphaChange}
                              onEditEnd={history?.finish} readOnly={locked} />
                          </label>
                        </>
                      )
                      : null
                  }
                  {
                    colorKey
                      ? (
                        <>
                          <label>
                            Position:
                            <NumberInput value={colorKey.position} onChange={handlePositionChange}
                              onEditEnd={history?.finish} readOnly={locked} />
                          </label>
                          <label>
                            Color:
                            <ColorPicker
                              value={colorKey.value}
                              onChange={handleColorChange}
                              onGestureStart={history ? beginGesture : undefined}
                              onGestureEnd={history ? endGesture : undefined}
                              onHistoryStep={history?.step}
                            />
                          </label>
                        </>
                      )
                      : null
                  }
                  {
                    !alphaKey && !colorKey
                      ? <>Select a key to edit.</>
                      : null
                  }
                </div>
              </div>
            )
            : null
        }
      </div>,
      document.body,
    )
  )
})

export default GradientEditorPopup;
