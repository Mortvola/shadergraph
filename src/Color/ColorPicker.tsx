import React from 'react';
import styles from './ColorPicker.module.scss'
import ColorPickerPopup from './ColorPickerPopup';
import type { ColorGestureHandlers } from './ColorSlider';
import ColorMutator from './ColorMutator';
import Color from './Color';
import { observer } from 'mobx-react-lite';

type PropsType = ColorGestureHandlers & {
  value: number[],
  disabled?: boolean,
  useHdr?: boolean,
  useAlpha?: boolean,
  onChange: (value: number[]) => void,
  onHistoryStep?: (direction: 'undo' | 'redo') => void,
}

const ColorPicker: React.FC<PropsType> = observer(({
  value,
  disabled = false,
  useHdr = false,
  useAlpha = false,
  onChange,
  onGestureStart,
  onGestureEnd,
  onHistoryStep,
}) => {
  const [open, setOpen] = React.useState<DOMRect | null>();
  const ref = React.useRef<HTMLDivElement>(null);
  const [hdr, setHdr] = React.useState<number[]>([0, 0, 0, 1])

  React.useEffect(() => {
    const cm = new ColorMutator(new Color(value[0], value[1], value[2], value[3]))

    setHdr(cm.colorHdr)
  }, [value])

  const handleClose = () => {
    onGestureEnd?.();
    setOpen(null);
  }

  const handleOpenClick: React.MouseEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation()
    event.preventDefault()

    const element = ref.current;

    if (element && !disabled) {
      const rect = element.getBoundingClientRect();

      setOpen(rect);
    }
  }

  return (
    <>
      <div
        ref={ref}
        className={styles.sample}
        aria-disabled={disabled || undefined}
        style={{ backgroundColor: `color(srgb-linear ${hdr[0]} ${hdr[1]} ${hdr[2]})` }}
        onClick={handleOpenClick}
      />
      {
          open
            ? (
              <ColorPickerPopup
                value={value}
                onChange={onChange}
                onGestureStart={onGestureStart}
                onGestureEnd={onGestureEnd}
                onHistoryStep={onHistoryStep}
                onClose={handleClose}
                parentRect={open}
                useHdr={useHdr}
                useAlpha={useAlpha}
              />
            )
            : null
      }
    </>
  )
})

export default ColorPicker;
