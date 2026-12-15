import React from 'react';
import { createPortal } from 'react-dom';
import NumberInput from '../Inspector/NumberInput';
import styles from './ColorPicker.module.scss';
import ColorMutator from './ColorMutator';
import Color from './Color';
import HsvPicker from './HsvPicker';
import RgbPicker from './RgbPicker';
import HdrPicker from './HdrPicker';
import ColorSlider, { type ColorGestureHandlers } from './ColorSlider';

type PropsType = ColorGestureHandlers & {
  value: number[],
  useAlpha?: boolean,
  useHdr?: boolean,
  parentRect: DOMRect,
  onChange: (value: number[]) => void,
  onClose: () => void,
  onHistoryStep?: (direction: 'undo' | 'redo') => void,
}

enum ColorMode {
  RGB,
  HSV,
  HDR,
}

const ColorPickerPopup: React.FC<PropsType> = ({
  value,
  useAlpha = false,
  useHdr = false,
  parentRect,
  onChange,
  onClose,
  onGestureStart,
  onGestureEnd,
  onHistoryStep,
}) => {
  const [alpha, setAlpha] = React.useState<number>(useAlpha ? value[3] : 1);
  const [intensity, setIntensity] = React.useState<number>(0)

  const ref = React.useRef<HTMLDivElement>(null);
  const popupRef = React.useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState<React.CSSProperties>();

  const colorMutator = React.useMemo(
    () => new ColorMutator(new Color(value[0], value[1], value[2], value[3])),
    [value],
  );
  const [colorMode, setColorMode] = React.useState<ColorMode>(ColorMode.HDR)
  const useHistoryShortcuts = onHistoryStep !== undefined;

  React.useLayoutEffect(() => {
    if (useHistoryShortcuts) {
      popupRef.current?.focus({ preventScroll: true });
    }
  }, [useHistoryShortcuts]);

  const gestureHandlers = {
    onGestureStart,
    onGestureEnd: (cancelled?: boolean) => {
      onGestureEnd?.(cancelled);
      if (useHistoryShortcuts) {
        popupRef.current?.focus({ preventScroll: true });
      }
    },
  };

  React.useEffect(() => {
    setIntensity(colorMutator.exposureValue);
    setAlpha(useAlpha ? value[3] : 1);
  }, [colorMutator, useAlpha, value]);

  React.useLayoutEffect(() => {
    const wrapperElement = ref.current;
    const popupElement = popupRef.current;

    if (wrapperElement && popupElement) {
      const wrapperRect = wrapperElement.getBoundingClientRect();
      const popupRect = popupElement.getBoundingClientRect()

      if (parentRect.left + popupRect.width <= wrapperRect.right) {
        setPosition({ left: parentRect.left, bottom: wrapperRect.bottom - parentRect.top });
      } else {
        setPosition({ right: wrapperRect.right - parentRect.right, bottom: wrapperRect.bottom - parentRect.top });
      }
    }
  }, [])

  const handleChange = () => {
    setIntensity(colorMutator.exposureValue);
    onChange(colorMutator.colorHdr);
  };

  const handleAlphaChange = (a: number) => {
    colorMutator.setColorChannel(3, a);
    setAlpha(a);
    onChange(colorMutator.colorHdr);
  };

  const handleAlphaSliderChange = (a: number) => {
    handleAlphaChange(a / 1000);
  }

  const handleIntensityChange = (newIntensity: number) => {
    colorMutator.exposureValue = newIntensity;
    handleChange();
  };

  const handleClick: React.MouseEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation();
    if (useHistoryShortcuts && !event.currentTarget.contains(document.activeElement)) {
      event.currentTarget.focus({ preventScroll: true });
    }
  }

  const handleHistoryKey: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (!onHistoryStep || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey
      || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onHistoryStep(event.shiftKey ? 'redo' : 'undo');
  };

  const handleColorModeChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    setColorMode(parseInt(event.target.value, 10))
  }

  return (
    createPortal(
      <div
        ref={ref}
        className={styles.wrapper}
        onClick={onClose}
      >
        <div
          ref={popupRef}
          className={styles.popup}
          style={position}
          tabIndex={useHistoryShortcuts ? -1 : undefined}
          onKeyDownCapture={useHistoryShortcuts ? handleHistoryKey : undefined}
          onClick={handleClick}
        >
          <select className={styles.colorMode} value={colorMode} onChange={handleColorModeChange}>
            <option value={ColorMode.HDR}>RGB 0.0-1.0</option>
            <option value={ColorMode.RGB}>RGB 0-255</option>
            <option value={ColorMode.HSV}>HSV</option>
          </select>
          {
            (() => {
              switch (colorMode) {
                case ColorMode.HDR:
                  return (
                    <HdrPicker {...gestureHandlers} colorMutator={colorMutator} onChange={handleChange} />
                  )

                  case ColorMode.RGB:
                    return (
                      <RgbPicker {...gestureHandlers} colorMutator={colorMutator} onChange={handleChange} />
                    )

                case ColorMode.HSV:
                  return (
                    <HsvPicker {...gestureHandlers} colorMutator={colorMutator} onChange={handleChange} />
                  )
              }

              return null
            })()
          }
          {
            useAlpha
              ? (
                <label>
                  A:
                  <ColorSlider
                    {...gestureHandlers}
                    className={styles.alphaGradient} value={alpha * 1000}
                    min={0}
                    max={1000}
                    onChange={handleAlphaSliderChange}
                  />
                  <NumberInput value={alpha} onChange={handleAlphaChange} />
                </label>
              )
              : null
          }
          {
            useHdr
              ? (
                <label>
                  Intensity:
                  <NumberInput value={intensity} onChange={handleIntensityChange} />
                </label>
              )
              : null
          }
        </div>
      </div>,
      document.body,
    )
  )
}

export default ColorPickerPopup;
