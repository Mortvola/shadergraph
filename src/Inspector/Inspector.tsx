import React from 'react';
import styles from './Inspector.module.scss'
import Material from './Material';
import { observer } from 'mobx-react-lite';
import { textureManager } from '../Renderer/Textures/TextureManager';
import type Texture from '../Renderer/Textures/Texture';
import SceneObject from './SceneObject';
import type { MaterialItemInterface } from '../State/types';
import type { SceneObjectInterface } from '../Scene/Types/Types';
import { isSceneItem, type ProjectItemLike, ProjectItemType } from '../Project/Types/types';
import SceneEnvironment from './SceneEnvironment';
import EnvironmentPreview from './EnvironmentPreview';
import EnvironmentProjectItem from '../Project/Types/EnvironmentProjectItem';
import type SceneNode from '../Scene/Types/SceneNode';

type PropsType = {
  selectedItem: ProjectItemLike | null,
  selectedNode?: SceneNode | null,
}

const TextureSettings = observer(({ name, texture }: { name: string, texture: Texture }) => {
  const [error, setError] = React.useState<string | null>(null);

  const handleFlipYChange: React.ChangeEventHandler<HTMLInputElement> = async (event) => {
    const checked = event.currentTarget.checked;
    setError(null);
    try {
      await textureManager.setFlipY(texture, checked);
    }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update Flip Y.');
    }
  };

  return (
    <div className={styles.inspector}>
      <div>
        <div>{name}</div>
        <label>
          <input
            type="checkbox"
            checked={texture.flipY}
            disabled={texture.updatingFlipY}
            onChange={handleFlipYChange}
          />
          Flip Y
        </label>
        {error && <div role="alert">{error}</div>}
      </div>
    </div>
  );
});

const EnvironmentSettings = observer(({ entry }: { entry: EnvironmentProjectItem }) => {
  const metadata = entry.item;
  return (
    <div className={styles.inspector}>
      <div>
        <section aria-label="Environment" className={styles.environment}>
          <strong>{entry.name}</strong>
          {metadata && <EnvironmentPreview key={metadata.id} asset={metadata} />}
          {metadata ? (
            <dl>
              <dt>Format</dt><dd>Radiance HDR (RGBE)</dd>
              <dt>Dimensions</dt><dd>{metadata.width} × {metadata.height}</dd>
              <dt>Projection</dt><dd>Equirectangular</dd>
              <dt>Color space</dt><dd>Linear sRGB</dd>
              <dt>Content revision</dt><dd>{metadata.revision}</dd>
              <dt>Importer version</dt><dd>{metadata.importerVersion}</dd>
            </dl>
          ) : entry.loadError ? (
            <div role="alert">
              <div>{entry.loadError}</div>
              <button type="button" onClick={() => void entry.getItem()}>Retry</button>
            </div>
          ) : <div role="status">Loading environment metadata…</div>}
        </section>
      </div>
    </div>
  );
});

const Inspector: React.FC<PropsType> = observer(({
  selectedItem,
  selectedNode,
}) => {
  if (selectedItem instanceof EnvironmentProjectItem) {
    return <EnvironmentSettings entry={selectedItem} />;
  }

  if (selectedItem?.type === 'texture' && selectedItem.item) {
    const texture = selectedItem.item as Texture;
    return <TextureSettings key={texture.id} name={selectedItem.name} texture={texture} />;
  }

  const renderView = () => {
    if (selectedNode) {
      return <SceneObject sceneObject={selectedNode.sceneObject} />
    }

    if (isSceneItem(selectedItem)) {
      return selectedItem.item ? <SceneEnvironment key={selectedItem.id} scene={selectedItem.item} /> : null;
    }

    if (selectedItem) {
      switch (selectedItem.type) {
        case ProjectItemType.SceneObject:
          return (
            selectedItem.item
              ? <SceneObject sceneObject={selectedItem.item as SceneObjectInterface} />
              : null
          )

        case ProjectItemType.Material:
          return (
            <Material materialItem={selectedItem.item as MaterialItemInterface} />
          )

        // case 'particle':
        //   const particle: ParticleSystem | null = project.selectedItem.getItem()

        //   if (particle) {
        //     return (
        //       <Particle particleSystem={particle} />
        //     )
        //   }
      }
    }

    return null;
  }

  return (
    <div className={styles.inspector}>
      <div>
        {renderView()}
      </div>
    </div>
  )
})

export default Inspector;
