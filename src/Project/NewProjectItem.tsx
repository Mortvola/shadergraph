import React from 'react';
import { type FolderInterface, type ProjectInterface } from './Types/types';
import { observer } from 'mobx-react-lite';
import { useStores } from '../State/store';

type PropsType = {
  project: ProjectInterface,
  folder: FolderInterface,
}

const NewProjectItem: React.FC<PropsType> = observer(({
  project,
  folder,
}) => {
  const store = useStores();

  const [name, setName] = React.useState<string>('');
  const [error, setError] = React.useState<string | null>(null);
  const submitting = React.useRef(false);

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = async (event) => {
    if (event.code === 'Escape') {
      project.cancelNewItem(folder);
      setName('');
      setError(null);
      return;
    }

    const type = folder.newItemType;
    if (event.code !== 'Enter' || type === null || !name.length || submitting.current) {
      return;
    }

    submitting.current = true;
    setError(null);
    try {
      const item = await project.createNewItem(name, type, folder);
      if (item && project === store.project) {
        project.cancelNewItem(folder);
        setName('');
        await store.selectItem(item, project);
        await store.openItem(item, project);
      }
    }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the project item.');
    }
    finally {
      submitting.current = false;
    }
  }

  const handleBlur = () => {
    project.cancelNewItem(folder);
    setName('');
    setError(null);
  }

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    setName(event.target.value);
    setError(null);
  }

  if (folder.newItemType !== null) {
    return (
      <>
        <input
          type="text"
          value={name}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          autoFocus
        />
        {error && <div role="alert">{error}</div>}
      </>
    )
  }

  return null;
})

export default NewProjectItem;
