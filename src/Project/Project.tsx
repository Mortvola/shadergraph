import React from 'react';
import type { ProjectInterface, ProjectItemLike } from './Types/types';
import { useStores } from '../State/store';
import { observer } from 'mobx-react-lite';
import { FolderOpen } from 'lucide-react';
import { PanelHeader } from '../Widgets/PanelTitle';
import ProjectFolder from './ProjectFolder';
import ProjectToolbar from './ProjectToolbar';
import styles from './Project.module.scss';

type PropsType = {
  project: ProjectInterface,
  className?: string,
}

const Project: React.FC<PropsType> = observer(({
  project,
  className,
}) => {
  const store = useStores();
  const scrollRef = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    const panel = scrollRef.current;
    if (panel) {
      panel.scrollTop = 0;
    }
  }, [project]);

  const handleSelect = (item: ProjectItemLike) => {
    store.selectItem(item, project);
  }

  const handleOpen = (item: ProjectItemLike) => {
    store.openItem(item, project)
  }

  return (
    <div className={`${styles.layout} ${className ?? ''}`}>
      <PanelHeader icon={FolderOpen} name="Project" itemName={project.projectItems?.name}>
        {project.projectItems && <ProjectToolbar />}
      </PanelHeader>
      <div ref={scrollRef} className={styles.project}>
        {
          project.projectItems
            ? (
              <ProjectFolder
                project={project}
                folder={project.projectItems}
                onSelect={handleSelect}
                onOpen={handleOpen}
                level={0}
              />
            )
            : null
        }
      </div>
    </div>
  )
})

export default Project;
