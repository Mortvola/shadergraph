import React from 'react';
import { Button, Form, Modal } from 'react-bootstrap';
import type Project from './Types/Project';

export default function ProjectSettingsDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const [slots, setSlots] = React.useState(project.pointShadowSlots);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string>();

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;

    setSaving(true);
    setError(undefined);
    try {
      await project.savePointShadowSlots(slots);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the project settings.');
      setSaving(false);
    }
  }

  return (
    <Modal show onHide={() => { if (!saving) onClose(); }} aria-labelledby="project-settings-title">
      <Form onSubmit={save}>
        <Modal.Header closeButton={!saving}>
          <Modal.Title id="project-settings-title">Project Settings</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Form.Group controlId="project-point-shadow-slots">
            <Form.Label>Point Shadow Slots</Form.Label>
            <Form.Select
              value={slots}
              disabled={saving}
              onChange={(event) => setSlots(event.currentTarget.value === '4' ? 4 : 2)}
            >
              <option value={2}>2</option>
              <option value={4}>4</option>
            </Form.Select>
            <Form.Text>Maximum number of point lights that can cast shadows at once.</Form.Text>
          </Form.Group>
          {error && <p className="text-danger mt-2 mb-0" role="alert">{error}</p>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving || slots === project.pointShadowSlots}>Save</Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}
