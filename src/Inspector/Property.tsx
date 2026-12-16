import React from 'react';
import styles from './Property.module.scss';
import Select from './Select';
import { observer } from 'mobx-react-lite';
import type { PropertyBaseInterface } from '../Renderer/Properties/Types';
import type SceneNode from '../Scene/Types/SceneNode';
import { type ComponentType } from '../Renderer/Types';

type OverrideAction = { label: string, action: () => void };

type PropsType = {
  label: string,
  htmlFor?: string,
  property: Pick<PropertyBaseInterface, 'override'> & { readonly pendingOverride?: boolean },
  draftOverride?: boolean,
  children?: React.ReactNode,
  onDragOver?: (event: React.DragEvent<HTMLLabelElement>) => void,
  onDrop?: (event: React.DragEvent<HTMLLabelElement>) => void,
  className?: string,
  sceneNode: SceneNode,
  componentType: ComponentType,
  propertyPath: string,
  actions?: () => OverrideAction[],
}

const Property: React.FC<PropsType> = observer(({
  label,
  htmlFor,
  property,
  draftOverride,
  children,
  onDragOver,
  onDrop,
  sceneNode,
  componentType,
  propertyPath,
  actions,
}) => {
  const [open, setOpen] = React.useState<{
    rect: DOMRect;
    options: OverrideAction[];
  } | null>(null);
  const ref = React.useRef<HTMLLabelElement>(null);

  const handleOpenClick: React.MouseEventHandler<HTMLLabelElement> = (event) => {
    if (htmlFor && !property.override) return;
    event.stopPropagation();
    event.preventDefault();

    if (property.override && ref.current) {
      const options = actions?.() ?? sceneNode.scene.getApplyTargets(sceneNode, componentType, propertyPath);
      if (options.length) setOpen({ rect: ref.current.getBoundingClientRect(), options });
    }
  }

  const handleClose = () => {
    setOpen(null);
  }

  const onSelect = (action: (() => void) | undefined) => {
    if (action !== undefined) {
      action()
    }
  }

  return (
    <>
      <label
        htmlFor={htmlFor}
        ref={ref}
        className={property.override ? styles.overriden
          : property.pendingOverride || draftOverride ? styles.pendingOverride : undefined}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onClick={handleOpenClick}
      >
        {`${label}:`}
      </label>
      {children}
      {
        open
          ? (
            <Select
              onSelect={onSelect}
              onClose={handleClose}
              rect={open.rect}
              options={open.options}
            />
          )
          : null
      }
    </>
  )
})

export default Property;
