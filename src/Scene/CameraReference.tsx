import React from 'react';
import Dropdown from 'react-bootstrap/Dropdown';
import { Eye, EyeOff } from 'lucide-react';
import { observable, runInAction, when } from 'mobx';
import { observer } from 'mobx-react-lite';
import type SceneNode from './Types/SceneNode';
import styles from '../MainView.module.scss';

function release(image?: HTMLImageElement) {
  if (!image) return;
  URL.revokeObjectURL(image.src);
  image.removeAttribute('src');
}

// Keep the decoded element itself. Switching cameras and adjusting opacity
// never creates another image, texture or copy of the original file.
class Photo {
  private readonly state = observable.object({
    image: undefined as HTMLImageElement | undefined,
    pending: undefined as HTMLImageElement | undefined,
    error: '', name: '', visible: true, opacity: 50,
  }, {}, { deep: false });

  get settings() { return this.state; }

  async load(file: File) {
    const image = new Image();
    image.alt = '';
    image.draggable = false;
    const state = this.state;
    release(state.pending);
    runInAction(() => {
      state.pending = image;
      state.error = '';
    });
    try {
      image.src = URL.createObjectURL(file);
      await image.decode();
      if (state.pending !== image) return;
      release(state.image);
      runInAction(() => {
        state.pending = undefined;
        state.image = image;
        state.name = file.name;
        state.visible = true;
      });
    } catch {
      if (state.pending !== image) return;
      release(image);
      runInAction(() => {
        state.pending = undefined;
        state.error = 'This browser could not open ' + file.name
          + '. For HEIC or other unsupported formats, convert a local copy to JPEG or PNG and try again.';
      });
    }
  }

  clear() {
    release(this.state.pending);
    release(this.state.image);
    runInAction(() => {
      this.state.pending = this.state.image = undefined;
      this.state.error = this.state.name = '';
      this.state.visible = true;
      this.state.opacity = 50;
    });
  }
}

class References {
  private readonly photos = new Map<SceneNode, { photo: Photo, stop: () => void }>();

  forCamera(node: SceneNode) {
    const existing = this.photos.get(node);
    if (existing) return existing.photo;
    const photo = new Photo();
    const stop = when(() => !node.sceneObject.components.Camera || !node.scene.isOpenPlacement(node), () => {
      photo.clear();
      this.photos.delete(node);
    });
    this.photos.set(node, { photo, stop });
    return photo;
  }

  dispose() {
    for (const { photo, stop } of this.photos.values()) {
      stop();
      photo.clear();
    }
    this.photos.clear();
  }
}

const Controls = observer(function Controls({ photo }: { photo: Photo }) {
  const input = React.useRef<HTMLInputElement>(null);
  const state = photo.settings;
  const toggle = state.visible ? 'Hide reference' : 'Show reference';
  return <>
    <Dropdown autoClose="outside">
      <Dropdown.Toggle size="sm" variant="light">Reference</Dropdown.Toggle>
      <Dropdown.Menu align="end" className={styles.referenceMenu}>
        <input hidden ref={input} type="file" accept="image/*,.heic,.heif" aria-label="Reference photo"
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void photo.load(file);
          }} />
        <button type="button" onClick={() => input.current?.click()}>
          {state.image ? 'Replace photo…' : 'Load photo…'}
        </button>
        {state.pending && <small role="status">Loading photo…</small>}
        {state.error && <small role="alert">{state.error}</small>}
        {state.image && <>
          <small>{state.name}</small>
          <label>Opacity · {state.opacity}%
            <input type="range" min={0} max={100} aria-label="Reference opacity" value={state.opacity}
              onChange={event => {
                const value = event.currentTarget.valueAsNumber;
                runInAction(() => { state.opacity = value; });
              }} />
          </label>
        </>}
        {(state.image || state.pending || state.error) &&
          <button type="button" onClick={() => photo.clear()}>Clear reference</button>}
        <small>Local to this camera until the scene closes.</small>
      </Dropdown.Menu>
    </Dropdown>
    {state.image && <button type="button" aria-label={toggle} title={toggle}
      onClick={() => runInAction(() => { state.visible = !state.visible; })}>
      {state.visible ? <Eye size={16} /> : <EyeOff size={16} />}
    </button>}
  </>;
});

const Overlay = observer(function Overlay({ photo }: { photo: Photo }) {
  const frame = React.useRef<HTMLDivElement>(null);
  const { image, visible, opacity } = photo.settings;
  React.useLayoutEffect(() => {
    if (!image || !visible) return;
    frame.current?.appendChild(image);
    return () => image.remove();
  }, [image, visible]);
  return image && visible ? <div ref={frame} aria-hidden="true" className={styles.referenceFrame}
    style={{ opacity: opacity / 100 }} /> : null;
});

export function useCameraReference(root?: SceneNode, camera?: SceneNode) {
  const references = React.useMemo(() => new References(), [root]);
  React.useLayoutEffect(() => () => references.dispose(), [references]);
  const [current, setCurrent] = React.useState<{ node: SceneNode, photo: Photo }>();
  React.useLayoutEffect(() => {
    setCurrent(camera && { node: camera, photo: references.forCamera(camera) });
  }, [references, camera]);
  if (!camera || current?.node !== camera) return;
  return { controls: <Controls photo={current.photo} />, overlay: <Overlay photo={current.photo} /> };
}
