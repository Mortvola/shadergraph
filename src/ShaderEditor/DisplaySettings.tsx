import React from 'react';
import type Display from '../Renderer/ShaderBuilder/Nodes/Display';
import { observer } from 'mobx-react-lite';
import { BlendMode } from '../Renderer/ShaderBuilder/Types';
import styles from './DisplaySettings.module.scss';
import { runInAction } from 'mobx';
import type { CullMode, LightingModel } from '../Renderer/ShaderBuilder/Types';
import Checkbox from './Controls/Checkbox';

type PropsType = {
  node: Display,
  style?: React.CSSProperties,
}

const DisplaySettings: React.FC<PropsType> = observer(({
  node,
  style,
}) => {
  const handleBlendModeChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    runInAction(() => {
      node.settings.blendMode = event.target.value as BlendMode;
    })
  }

  const handlePointerDown: React.MouseEventHandler = (event) => {
    event.stopPropagation()
  }

  const handleClick: React.MouseEventHandler = (event) => {
    event.stopPropagation()
  }

  const handleTransparencyChange = (value: boolean) => {
    runInAction(() => {
      node.settings.transparent = value;
    })
  }

  const handleCullChange: React.ChangeEventHandler<HTMLSelectElement> = (event) => {
    runInAction(() => {
      node.settings.cullMode = event.target.value as CullMode
    })
  }

  const handleDepthWriteChange = (value: boolean) => {
    runInAction(() => {
      node.settings.depthWriteEnabled = value;
    })
  }

  const pbr = node.model === 'pbr';

  return (
    <div className={styles.settings} style={style} onPointerDown={handlePointerDown} onClick={handleClick}>
      <label>
        Lighting Model
        <select value={node.model} onChange={event => node.setModel(event.target.value as LightingModel)}>
          <option value="unlit">Unlit</option>
          <option value="blinn-phong">Blinn–Phong</option>
          <option value="pbr">PBR</option>
        </select>
      </label>
      <Checkbox disabled={pbr} value={node.settings.transparent} label="Transparent"
        onChange={handleTransparencyChange} />
      <label>
        Blend Mode:
        <select disabled={pbr} value={node.settings.blendMode} onChange={handleBlendModeChange}>
          <option value={BlendMode.Alpha}>Alpha</option>
          <option value={BlendMode.Addititve}>Additive</option>
        </select>
      </label>
      <label>
        Cull Mode
        <select value={node.settings.cullMode} onChange={handleCullChange}>
          <option value="none">None</option>
          <option value="back">Back</option>
          <option value="front">Front</option>
        </select>
      </label>
      <Checkbox disabled={pbr} value={node.settings.depthWriteEnabled} label="Depth Write Enabled"
        onChange={handleDepthWriteChange} />
      {pbr && <small>PBR requires opaque meshes with depth writes enabled.</small>}
    </div>
  )
})

export default DisplaySettings;
