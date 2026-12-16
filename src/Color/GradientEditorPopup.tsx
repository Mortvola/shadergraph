import React from 'react';
import { createPortal } from 'react-dom';
import { observer } from 'mobx-react-lite';
import type Gradient from '../Renderer/ParticleSystem/Gradient';
import NumberInput from '../Inspector/NumberInput';
import ColorPicker from './ColorPicker';
import { getGradientCss } from './Color';
import type { GradientHistory } from './GradientEditor';
import GradientKeys from './GradientKeys';
import usePickerPosition from './usePickerPosition';
import styles from './ColorPicker.module.scss';

export const GradientStrip = observer(function GradientStrip({ value }: { value: Gradient }) {
  const stops = getGradientCss(value.colorKeys, value.alphaKeys);
  return <span style={{ background: 'linear-gradient(90deg in srgb-linear, ' + stops + ')' }} />;
});

type Channel = 'alpha' | 'color';
type Selection = { index: number; channel: Channel; id: number };

const GradientEditorPopup = observer(function GradientEditorPopup({ gradients, history, onClose, rect }: {
  gradients: Gradient[];
  history: GradientHistory;
  onClose(): void;
  rect: DOMRect;
}) {
  const { ref, style } = usePickerPosition(rect);
  const [selected, select] = React.useState<Selection>();
  const gradient = selected && gradients[selected.index];
  const alpha = selected?.channel === 'alpha' && gradient?.alphaKeys.find(k => k.id === selected.id);
  const color = selected?.channel === 'color' && gradient?.colorKeys.find(k => k.id === selected.id);
  const key = alpha || color;
  const keys = selected?.channel === 'alpha' ? gradient?.alphaKeys : gradient?.colorKeys;
  const fixed = !key || !keys || key === keys[0] || key === keys[keys.length - 1];
  const { edit, locked, commit, cancel } = history;
  const gesture = {
    disabled: locked,
    onGestureStart: history.begin,
    onGestureEnd: (cancelled?: boolean) => cancelled ? cancel() : commit(),
  };
  const numeric = { onEditEnd: commit, onEditCancel: cancel, onInvalidInput: cancel, readOnly: locked };

  React.useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [ref]);

  function move(value: Gradient, channel: Channel, id: number, position: number) {
    if (position < 0 || position > 1) return cancel();
    edit(() => channel === 'alpha' ? value.moveAlphaKey(id, position) : value.moveColorKey(id, position));
  }

  function row(value: Gradient, index: number, channel: Channel) {
    const active = selected?.index === index && selected.channel === channel;
    const alpha = channel === 'alpha';
    return <GradientKeys label={'Gradient ' + (index + 1) + ' ' + channel}
      keys={alpha ? value.alphaKeys : value.colorKeys} selected={active ? selected.id : undefined}
      select={id => select({ index, channel, id })} {...gesture}
      add={position => {
        const next = edit(() => alpha ? value.addAlphaKey(position) : value.addColorKey(position), true);
        if (next) select({ index, channel, id: next.id });
      }}
      move={(id, position) => move(value, channel, id, position)} />;
  }

  function remove() {
    if (!gradient || !selected || locked || fixed) return;
    edit(() => alpha ? gradient.deleteAlphaKey(selected.id) : gradient.deleteColorKey(selected.id), true);
    select(undefined);
    ref.current?.focus({ preventScroll: true });
  }

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = event => {
    event.stopPropagation();
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      cancel();
      onClose();
    } else if (!event.altKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      history.step(event.shiftKey ? 'redo' : 'undo');
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      remove();
    }
  };

  return createPortal(
    <div className={styles.wrapper} onClick={onClose}>
      <div ref={ref} style={style} className={styles.gradientPopup} role="dialog" aria-label="Gradient editor"
        tabIndex={-1} onClick={e => e.stopPropagation()} onKeyDown={handleKeyDown}>
        {gradients.map((value, index) => <div key={index}>
          <div className={styles.gradientHeading}>
            <strong>Gradient{gradients.length > 1 && ' ' + (index + 1)}</strong>
            {index === 0 && <span>Alpha above · Color below</span>}
          </div>
          {row(value, index, 'alpha')}
          <div className={styles.gradientGraph + ' ' + styles.checkerboard}>
            <GradientStrip value={value} />
          </div>
          {row(value, index, 'color')}
        </div>)}
        <div className={styles.gradientControls}>
          {selected && gradient && key ? <>
            <label>Position
              <NumberInput {...numeric} readOnly={locked || fixed} value={key.position} ariaLabel="Key position"
                onChange={position => move(gradient, selected.channel, selected.id, position)} />
            </label>
            {alpha && <label>Alpha
              <NumberInput {...numeric} value={Math.round(alpha.value * 255)} ariaLabel="Key alpha"
                onChange={a => edit(() => gradient.alphaChange(alpha.id, a))} />
            </label>}
            {color && <div>Color
              <ColorPicker {...gesture} ariaLabel="Key color" useHdr value={color.value}
                onChange={rgb => edit(() => gradient.colorChange(color.id, rgb.slice(0, 3)))}
                onEditEnd={commit} onEditCancel={cancel} onHistoryStep={history.step} />
            </div>}
            <button type="button" disabled={fixed || locked} onClick={remove}>Delete key</button>
          </> : 'Click a key to edit or an empty track to add one.'}
        </div>
      </div>
    </div>, document.body,
  );
});

export default GradientEditorPopup;
