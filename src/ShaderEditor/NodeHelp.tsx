import React from 'react';
import { CircleHelp } from 'lucide-react';
import Overlay from 'react-bootstrap/Overlay';
import Popover from 'react-bootstrap/Popover';
import styles from './Node.module.scss';

type PropsType = {
  name: string;
  description: string;
};

const NodeHelp: React.FC<PropsType> = ({ name, description }) => {
  const button = React.useRef<HTMLButtonElement>(null);
  const id = React.useId();
  const [show, setShow] = React.useState(false);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.helpButton}
        aria-label={`About ${name}`}
        aria-expanded={show}
        aria-describedby={show ? id : undefined}
        onClick={(event) => {
          event.stopPropagation();
          setShow((open) => !open);
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <CircleHelp size={16} aria-hidden="true" />
      </button>
      <Overlay
        target={button.current}
        show={show}
        placement="right"
        flip
        rootClose
        rootCloseEvent="mousedown"
        onHide={(event) => {
          if (event.type !== 'mousedown' || !button.current?.contains(event.target as Node)) {
            setShow(false);
          }
        }}
      >
        {(props) => (
          <Popover
            {...props}
            id={id}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <Popover.Header as="h2">{name}</Popover.Header>
            <Popover.Body>{description}</Popover.Body>
          </Popover>
        )}
      </Overlay>
    </>
  );
};

export default NodeHelp;
