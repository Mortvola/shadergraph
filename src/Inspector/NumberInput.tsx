import React from 'react';
import styles from './NumberInput.module.scss';

type PropsType = {
  value: number,
  onChange?: (value: number) => void,
  onFocus?: () => void,
  onBlur?: () => void,
  onEditEnd?: () => void,
  readOnly?: boolean,
  title?: string,
  ariaLabel?: string,
}

const NumberInput: React.FC<PropsType> = ({
  value,
  onChange,
  onFocus,
  onBlur,
  onEditEnd,
  readOnly,
  title,
  ariaLabel,
}) => {
  const [stringValue, setStringValue] = React.useState<string>(value.toString())
  const editing = React.useRef(false);

  React.useEffect(() => {
    if (!onEditEnd || !editing.current) {
      setStringValue(value.toString());
    }
  }, [value, onEditEnd]);

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    setStringValue(event.target.value)

    const newValue = parseFloat(event.target.value);

    if (onChange && Number.isFinite(newValue)) {
      onChange(newValue)
    }
  }

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (event) => {
    event.stopPropagation();
    if (onEditEnd && event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  const handleBlur = () => {
    editing.current = false;
    if (onEditEnd) {
      onEditEnd();
      setStringValue(value.toString());
    }
    onBlur?.();
  }

  return (
    <input
      type="text"
      aria-label={ariaLabel}
      className={styles.input}
      value={stringValue}
      readOnly={readOnly}
      title={title}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onFocus={() => {
        editing.current = true;
        onFocus?.();
      }}
      onBlur={handleBlur}
    />
  )
}

export default NumberInput;
