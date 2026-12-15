import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import styles from './PanelTitle.module.scss';

type Props = { icon: LucideIcon, name: string };

export function PanelTitle({ icon: Icon, name }: Props) {
  return <strong className={styles.title}><Icon size={15} aria-hidden="true" />{name}</strong>;
}

type HeaderProps = Props & { itemName?: string, children?: ReactNode };

export function PanelHeader({ itemName, children, ...title }: HeaderProps) {
  return (
    <header className={styles.header}>
      <div className={styles.heading}>
        <PanelTitle {...title} />
        {itemName && <span className={styles.itemName} title={itemName}>· {itemName}</span>}
      </div>
      {children}
    </header>
  );
}
