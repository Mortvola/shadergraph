import React from 'react';
import GradientEditorPopup from './GradientEditorPopup';
import styles from './ColorPicker.module.scss'
import { getGradientCss } from './Color';
import { observer } from 'mobx-react-lite';
import type Gradient from '../Renderer/ParticleSystem/Gradient';

export type GradientHistory = {
  edit: <T>(mutation: () => T, grouping: 'discrete' | 'typing' | 'gesture') => T | undefined;
  finish: () => void;
  locked: boolean;
  step: (direction: 'undo' | 'redo') => void;
};

type PropsType = {
  value: Gradient,
  history?: GradientHistory,
}

const GradientEditor: React.FC<PropsType> = observer(({
  value,
  history,
}) => {
  const [open, setOpen] = React.useState<DOMRect | null>();
  const ref = React.useRef<HTMLDivElement>(null);
  const [colorGradient, setColorGradient] = React.useState<string>('')

  React.useEffect(() => {
    const gradients = getGradientCss(value.colorKeys, value.alphaKeys)
    setColorGradient(gradients)
  }, [value.alphaKeys, value.colorKeys])

  const handleOpenClick: React.MouseEventHandler = (event) => {
    event.stopPropagation();
    event.preventDefault();

    const element = ref.current;

    if (element && !history?.locked) {
      const rect = element.getBoundingClientRect();

      setOpen(rect);
    }
  }

  const handleClose = () => {
    history?.finish();
    setOpen(null);
  }

  return (
    <>
      <div
        ref={ref}
        className={`${styles.gradientSample} ${styles.checkerboard}`}
        onClick={handleOpenClick}
      >
        <div style={{ background: `linear-gradient(90deg, ${colorGradient})`}} />
      </div>
      {
        open
          ? (
            <GradientEditorPopup
              value={value}
              history={history}
              onClose={handleClose} rect={open}
            />
          )
          : null
      }
    </>
  )
})

export default GradientEditor;
