import React from 'react';
import Modal from 'react-bootstrap/Modal';
import Button from 'react-bootstrap/Button';
import Http from './Http/src';
import { DateTime } from 'luxon';
import styles from './OpenProjectDialog.module.scss';

type PropsType = {
  show?: boolean
  onHide?: () => void,
  onSelect?: (id: number) => void,
  switching?: boolean,
  error?: string | null,
}

const OpenProjectDialog: React.FC<PropsType> = ({
  show = false,
  onHide,
  onSelect,
  switching = false,
  error,
}) => {
  type ProjectEntry = {
    id: number,
    name: string,
    date: DateTime,
  }
  const [projects, setProjects] = React.useState<ProjectEntry[]>([]);
  const [selectedId, setSelectedId] = React.useState<number | null>(null);
  const [listError, setListError] = React.useState<string | null>(null);
  const [listing, setListing] = React.useState(false);

  React.useEffect(() => {
    if (!show) {
      return;
    }

    let active = true;
    setProjects([]);
    setSelectedId(null);
    setListError(null);
    setListing(true);

    const loadProjects = async () => {
      try {
        const response = await Http.get<{ id: number, name: string, date: string }[]>('/api/projects');
        if (!response.ok) {
          throw new Error('Could not load the list of projects.');
        }
        const body = await response.body();
        if (active) {
          setProjects(body.map(({ id, name, date }) => ({ id, name, date: DateTime.fromISO(date) })));
        }
      } catch {
        if (active) {
          setListError('Could not load the list of projects.');
        }
      } finally {
        if (active) {
          setListing(false);
        }
      }
    };

    void loadProjects();
    return () => { active = false };
  }, [show]);

  return (
    <Modal show={show} onHide={onHide}>
      <Modal.Header closeButton>
        <Modal.Title>Open Project</Modal.Title>
      </Modal.Header>

      <Modal.Body>
        {(listError || error) && <div role="alert">{listError || error}</div>}
        {listing && <div role="status">Loading projects…</div>}
        {switching && <div role="status">Opening project…</div>}
        {projects.map((project) => (
          <label key={project.id} className={styles.project} onDoubleClick={() => onSelect?.(project.id)}>
            <span>
              <input
                type="radio"
                name="project"
                checked={selectedId === project.id}
                onChange={() => setSelectedId(project.id)}
              />
              {' '}
              {project.name}
            </span>
            <span>{project.date.toLocaleString({ dateStyle: 'medium', timeStyle: 'short' })}</span>
          </label>
        ))}
      </Modal.Body>

      <Modal.Footer>
        <Button variant="secondary" onClick={onHide}>Cancel</Button>
        <Button
          variant="primary"
          disabled={selectedId === null || switching}
          onClick={() => { if (selectedId !== null) onSelect?.(selectedId) }}
        >
          Open
        </Button>
      </Modal.Footer>
    </Modal>
  )
}

export default OpenProjectDialog;
