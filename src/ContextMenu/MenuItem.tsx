import React from 'react';
import Overlay from 'react-bootstrap/Overlay';
import Tooltip from 'react-bootstrap/Tooltip';
import type { MenuActionRecord } from './types';
import styles from './ContextMenu.module.scss';

type PropsType = {
  originPosition: [number, number]
  item: MenuActionRecord
}

const MenuItem: React.FC<PropsType> = ({
  originPosition,
  item,
}) => {
  const [hoverTarget, setHoverTarget] = React.useState<HTMLDivElement | null>(null);
  const id = React.useId();

  const handleClick: React.MouseEventHandler<HTMLDivElement> = event => {
    if (item.disabled) {
      event.stopPropagation();
      return;
    }
    item.action(originPosition[0], originPosition[1]);
  }

  return (
    <div
      aria-disabled={item.disabled}
      aria-describedby={hoverTarget ? id : undefined}
      onClick={handleClick}
      onMouseEnter={item.description ? (event) => setHoverTarget(event.currentTarget) : undefined}
      onMouseLeave={item.description ? () => setHoverTarget(null) : undefined}
    >
      {item.name}
      {item.description && (
        <Overlay target={hoverTarget} show={hoverTarget !== null} placement="right" flip transition={false}>
          {(props) => (
            <Tooltip {...props} id={id} className={`${props.className ?? ''} ${styles.description}`}>
              {item.description}
            </Tooltip>
          )}
        </Overlay>
      )}
    </div>
  )
}

export default MenuItem;
