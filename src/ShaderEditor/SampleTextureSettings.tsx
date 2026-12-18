import React from 'react';
import styles from './SampleTextureSettings.module.scss';
import type SampleTexture from '../Renderer/ShaderBuilder/Nodes/SampleTexture';
import { observer } from 'mobx-react-lite';
import { textureInterpretation } from '../Renderer/Textures/TextureInterpretation';
import { runInAction } from 'mobx';

type PropsType = {
  node: SampleTexture,
  onChange: () => void,
  style?: React.CSSProperties,
}

type SamplerKey = keyof SampleTexture['samplerSettings'];

const SampleTextureSettings: React.FC<PropsType> = observer(({
  node,
  onChange,
  style,
}) => {
  const changeSetting = (key: SamplerKey) => (event: React.ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value;
    runInAction(() => { node.settings[key] = value; });
    onChange();
  };

  const changeInterpretation = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const value = textureInterpretation(event.target.value);
    runInAction(() => {
      if (value === 'legacy') delete node.settings.interpretation;
      else node.settings.interpretation = value;
    });
    onChange();
  };

  const handlePointerDown: React.MouseEventHandler = (event) => {
    event.stopPropagation()
  }

  const handleClick: React.MouseEventHandler = (event) => {
    event.stopPropagation()
  }

  return (
    <div className={styles.settings} style={style} onPointerDown={handlePointerDown} onClick={handleClick}>
      <label>
        Interpretation:
        <select value={node.interpretation} onChange={changeInterpretation}>
          <option value="legacy">Legacy</option>
          <option value="srgb">sRGB Color</option>
          <option value="linear">Linear Data</option>
        </select>
      </label>

      <label>
        U Address Mode:
        <select value={node.settings.addressModeU} onChange={changeSetting('addressModeU')}>
          <option value="clamp-to-edge">clamp to edge</option>
          <option value="repeat">repeat</option>
          <option value="mirror-repeat">mirror repeat</option>
        </select>
      </label>

      <label>
        V Address Mode:
        <select value={node.settings.addressModeV} onChange={changeSetting('addressModeV')}>
          <option value="clamp-to-edge">clamp to edge</option>
          <option value="repeat">repeat</option>
          <option value="mirror-repeat">mirror repeat</option>
        </select>
      </label>

      <label>
        Min Filter:
        <select value={node.settings.minFilter} onChange={changeSetting('minFilter')}>
          <option value="nearest">nearest</option>
          <option value="linear">linear</option>
        </select>
      </label>

      <label>
        Mag Filter:
        <select value={node.settings.magFilter} onChange={changeSetting('magFilter')}>
          <option value="nearest">nearest</option>
          <option value="linear">linear</option>
        </select>
      </label>

      <label>
        Mipmap Filter:
        <select value={node.settings.mipmapFilter} onChange={changeSetting('mipmapFilter')}>
          <option value="nearest">nearest</option>
          <option value="linear">linear</option>
        </select>
      </label>
    </div>
  )
})

export default SampleTextureSettings;
