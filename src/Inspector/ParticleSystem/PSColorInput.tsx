import React from 'react';
import { comparer } from 'mobx';
import { observer } from 'mobx-react-lite';
import ColorPicker from '../../Color/ColorPicker';
import { PSColorType, type PSColorDescriptor } from '../../Renderer/ParticleSystem/Types';
import PSColorTypeSelector from './PSColorTypeSelector';
import GradientEditor, { type GradientHistory } from '../../Color/GradientEditor';
import type PSColor from '../../Renderer/Properties/PSColor';
import type SceneNode from '../../Scene/Types/SceneNode';
import { ComponentType } from '../../Renderer/Types';

type PropsType = {
  value: PSColor,
  sceneNode: SceneNode,
  historyPath?: readonly string[],
}

const PSColorInput: React.FC<PropsType> = observer(({ value, sceneNode, historyPath }) => {
  const { scene } = sceneNode;
  const isOverride = !sceneNode.sceneObject.isTopLevel;
  const tracked = historyPath !== undefined && !isOverride && !sceneNode.modifierNode;
  const locked = !!tracked && scene.sceneHistoryPending;
  const dragging = React.useRef(false);
  const read = () => value.toDescriptor(false) ?? {};
  const step = (direction: 'undo' | 'redo') => { void scene.stepSceneHistory(direction); };

  const saveDescriptor = (
    changes: Partial<PSColorDescriptor>, grouping: 'typing' | 'discrete' | 'gesture', previewApplied = false,
  ) => {
    if (!historyPath) {
      return;
    }
    scene.setComponentProperty(sceneNode, {
      componentType: ComponentType.ParticleSystem,
      path: historyPath, grouping, previewApplied, defaultValue: {},
      field: {
        get: read,
        replace: (descriptor, override) => value.editWithoutAutosave(() => {
          value.applyDescriptor(descriptor);
          value.override = override;
        }),
      },
    }, { ...read(), ...changes });
  };

  const gradientHistory: GradientHistory | undefined = tracked ? {
    locked,
    step,
    finish: () => scene.finishPropertyEdits(),
    edit: (mutation, grouping) => {
      if (locked) {
        return;
      }
      const before = read();
      const result = value.editWithoutAutosave(mutation);
      if (!comparer.structural(before, read())) {
        saveDescriptor({}, grouping, true);
      }
      return result;
    },
  } : undefined;

  const changeColor = (index: 0 | 1, color: number[]) => {
    const pair: [number[], number[]] = [...value.color];
    pair[index] = [...color];
    if (tracked) {
      saveDescriptor({ color: pair }, dragging.current ? 'gesture' : 'typing');
    } else {
      value.color = { value: pair, override: isOverride };
    }
  };

  const picker = (index: 0 | 1) => (
    <ColorPicker
      value={value.color[index]}
      onChange={(color) => changeColor(index, color)}
      onGestureStart={tracked ? () => {
        scene.finishPropertyEdits();
        dragging.current = true;
      } : undefined}
      onGestureEnd={tracked ? () => {
        dragging.current = false;
        scene.finishPropertyEdits();
      } : undefined}
      onHistoryStep={tracked ? step : undefined}
      useAlpha
      useHdr
    />
  );

  const changeType = (type: PSColorType) => {
    if (tracked) {
      saveDescriptor({ type }, 'discrete');
    } else {
      value.style = { value: type, override: isOverride };
    }
  };

  return (
    <div style={{ display: 'flex', columnGap: '0.25rem' }}>
      {value.style === PSColorType.Constant || value.style === PSColorType.Random ? (
        <>
          {picker(0)}
          {value.style === PSColorType.Random && picker(1)}
        </>
      ) : (
        <>
          <GradientEditor value={value.gradients[0]} history={gradientHistory} />
          {value.style === PSColorType.RandomGradient && <GradientEditor value={value.gradients[1]} history={gradientHistory} />}
        </>
      )}
      <PSColorTypeSelector value={value.style} onChange={changeType} disabled={locked} />
    </div>
  );
});

export default PSColorInput;
