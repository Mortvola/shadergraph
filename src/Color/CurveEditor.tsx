import React from 'react';
import styles from './CurveEditor.module.scss'
import { observer } from 'mobx-react-lite';
import CurveEditorPopup from './CurveEditorPopup';
import type PSCurve from '../Renderer/Properties/PSCurve';

type PropsType = {
  value: PSCurve,
  isOverride: boolean,
  disabled?: boolean,
  range?: [number, number],
  onRangeChange?: (range: [number, number]) => void,
  onRangeEditEnd?: () => void,
  onCurveCommit?: () => void,
}

const CurveEditor: React.FC<PropsType> = observer(({
  value,
  isOverride,
  disabled,
  range,
  onRangeChange,
  onRangeEditEnd,
  onCurveCommit,
}) => {
  const [anchor, setAnchor] = React.useState<HTMLDivElement | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);
  // const [colorGradient, setColorGradient] = React.useState<string>('')

  // React.useEffect(() => {
  //   const gradients = getGradientCss(value.colorKeys, value.alphaKeys)
  //   setColorGradient(gradients)
  // }, [value.alphaKeys, value.colorKeys])

  const handleOpenClick: React.MouseEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    const element = ref.current;

    if (element && !disabled) {
      setAnchor(element);
    }
  }

  const handleClose = () => {
    setAnchor(null);
  }

  return (
    <>
      <div
        ref={ref}
        className={styles.sample}
        onClick={handleOpenClick}
      >
        <div />
      </div>
      {
        anchor
          ? (
            <CurveEditorPopup
              value={value}
              isOverride={isOverride}
              range={range}
              onRangeChange={onRangeChange}
              onRangeEditEnd={onRangeEditEnd}
              onCurveCommit={onCurveCommit}
              disabled={disabled}
              onClose={handleClose}
              anchor={anchor}
            />
          )
          : null
      }
    </>
  )
})

export default CurveEditor;
