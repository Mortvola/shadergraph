import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { CheckboxField } from '../Fields/Controls';
import type { InspectorField } from '../Fields/Metadata';
import type ParticleSystemProps from '../../Renderer/ParticleSystem/ParticleSystemProps';
import type SceneNode from '../../Scene/Types/SceneNode';
import styles from './PSModule.module.scss';
import componentStyles from '../Component.module.scss';

type Props = {
  node: SceneNode;
  owner: ParticleSystemProps;
  spec: InspectorField<ParticleSystemProps, boolean>;
  children: React.ReactNode;
};

export default function PSModule({ children, ...target }: Props) {
  const [open, setOpen] = React.useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <div className={styles.layout}>
      <div className={styles.header}>
        <CheckboxField {...target} className={styles.enabled} />
        <button type="button" aria-label={target.spec.label + ' settings'} aria-expanded={open}
          onClick={() => setOpen(previous => !previous)}>
          <Chevron size={16} />
        </button>
      </div>
      {open && <div className={componentStyles.properties}>{children}</div>}
    </div>
  );
}
