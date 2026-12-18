import React from 'react';
import { useStores } from '../State/store';
import { observer } from 'mobx-react-lite';
import { standardPbr } from '../Renderer/shaders/descriptors/StandardPbr';
import StandardPbrFields from './StandardPbrFields';
import ValueInput from '../ShaderEditor/Properties/ValueInput';
import styles from './Material.module.scss';
import type { MaterialItemInterface } from '../State/types';
import { materialManager } from '../Renderer/Materials/MaterialManager';
import { runInAction } from 'mobx';
import { shaderManager } from '../Renderer/shaders/ShaderManager';
import Value from '../Renderer/ShaderBuilder/Value';

type PropsType = {
  materialItem: MaterialItemInterface | null,
}

const Material: React.FC<PropsType> = observer(({
  materialItem,
}) => {
  const { project } = useStores()

  const handleValueChange = () => {
    if (materialItem) {
      void materialManager.applyPropertyValues(materialItem)
    }
  }

  const [shaders] = React.useState(project.getAllItemsOfType('shader'))

  const shaderId = materialItem?.shaderId;
  const [shaderLoad, setShaderLoad] = React.useState<{
    item: MaterialItemInterface;
    shaderId: number;
    result: { fields: string[] } | { error: string };
  } | null>(null);
  const currentLoad = shaderLoad?.item === materialItem && shaderLoad.shaderId === shaderId
    ? shaderLoad.result
    : null;

  React.useEffect(() => {
    if (!materialItem || shaderId === undefined || shaderId < 0) {
      return;
    }

    let active = true;
    const isCurrent = () => active && materialItem.shaderId === shaderId;
    const loadShader = async () => {
      try {
        const shader = await shaderManager.getShader(shaderId);
        if (!isCurrent()) {
          return;
        }
        if (!shader) {
          throw new Error('Could not load the material shader.');
        }

        const fields = (shader.descriptor.properties ?? []).filter((property) => property.dataType !== 'sampler');
        const missing = fields.filter(field =>
          !materialItem.properties.some(property => property.name === field.name));
        if (missing.length > 0) {
          runInAction(() => {
            materialItem.properties = [
              ...materialItem.properties,
              ...missing.map(({ name, dataType, value }) => ({
                name, value: new Value(dataType, value), builtin: false,
              })),
            ];
          });
        }
        setShaderLoad({ item: materialItem, shaderId, result: { fields: fields.map((field) => field.name) } });
      } catch (error) {
        if (isCurrent()) {
          const message = error instanceof Error ? error.message : 'Could not load the material shader.';
          setShaderLoad({ item: materialItem, shaderId, result: { error: message } });
        }
      }
    };

    void loadShader();
    return () => { active = false; };
  }, [materialItem, shaderId]);

  const [shaderChoice, setShaderChoice] = React.useState<{
    item: MaterialItemInterface;
    id: number;
    error?: string;
  } | null>(null);
  const currentChoice = shaderChoice?.item === materialItem ? shaderChoice : null;
  const choosingShader = currentChoice !== null && !currentChoice.error && currentChoice.id !== shaderId;
  const handleShaderChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    if (materialItem) {
      const choice = { item: materialItem, id: Number(event.target.value) };
      if (!Number.isInteger(choice.id)) {
        return;
      }
      setShaderChoice(choice);
      materialItem.setShaderId(choice.id).then(
        () => setShaderChoice((current) => current === choice ? null : current),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : 'Could not select the shader.';
          setShaderChoice((current) => current === choice ? { ...choice, error: message } : current);
        },
      );
    }
  }
  const saveError = materialItem ? materialManager.getSaveError(materialItem.id) : undefined;

  return (
    <>
      {saveError && <div role="alert">{saveError}</div>}
      {currentChoice?.error && <div role="alert">{currentChoice.error}</div>}
      <label>
        Shader:
        <select value={choosingShader ? currentChoice.id : shaderId} onChange={handleShaderChange}>
          <option value={standardPbr.id}>{standardPbr.name}</option>
          <option value={-1}>Decal</option>
          {
            shaders.map((s) => (
              <option key={s.id} value={s.itemId ?? -1}>{s.name}</option>
            ))
          }
        </select>
      </label>
      {(choosingShader || (shaderId !== undefined && shaderId >= 0 && currentLoad === null)) && (
        <div role="status">Loading shader properties…</div>
      )}
      {!choosingShader && currentLoad && 'error' in currentLoad && <div role="alert">{currentLoad.error}</div>}
      {!choosingShader && materialItem && currentLoad && 'fields' in currentLoad && (
        shaderId === standardPbr.id
          ? <StandardPbrFields key={materialItem.id} item={materialItem} />
          : currentLoad.fields.map((name) => {
            const property = materialItem.properties.find((entry) => entry.name === name);
            return property && (
              <div key={`${materialItem.id}:${shaderId}:${name}`} className={styles.property}>
                <div>{name}</div>
                <ValueInput value={property.value} onChange={handleValueChange} />
              </div>
            );
          })
      )}
    </>
  )
})

export default Material;
