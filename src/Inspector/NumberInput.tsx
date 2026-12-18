import React from 'react';
import styles from './NumberInput.module.scss';

type PropsType = {
  id?: string,
  value: number | string,
  onChange?: (value: number) => void,
  onFocus?: () => void,
  onBlur?: () => void,
  onEditEnd?: () => void,
  onEditCancel?: () => void,
  onInvalidInput?: (text: string) => void,
  ariaInvalid?: boolean,
  ariaDescribedBy?: string,
  tabIndex?: number,
  readOnly?: boolean,
  disabled?: boolean,
  title?: string,
  ariaLabel?: string,
}

const NumberInput: React.FC<PropsType> = ({
  id,
  value,
  onChange,
  onFocus,
  onBlur,
  onEditEnd,
  onEditCancel,
  onInvalidInput,
  readOnly,
  disabled,
  title,
  ariaLabel,
  ariaInvalid,
  ariaDescribedBy,
  tabIndex,
}) => {
  const [stringValue, setStringValue] = React.useState<string>(value.toString())
  const editing = React.useRef(false);

  React.useEffect(() => {
    if (!onEditEnd || !editing.current) {
      setStringValue(value.toString());
    }
  }, [value, onEditEnd]);

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    const text = event.target.value;
    setStringValue(text);

    // Cancellable drafts must not keep a valid prefix when the text is incomplete.
    const next = onInvalidInput ? Number(text) : parseFloat(text);
    if (text.trim() && Number.isFinite(next)) onChange?.(next);
    else onInvalidInput?.(text);
  }

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (event) => {
    event.stopPropagation();
    if (onEditCancel && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onEditCancel();
      event.currentTarget.blur();
    }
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
      id={id}
      type="text"
      aria-label={ariaLabel}
      aria-invalid={ariaInvalid}
      aria-describedby={ariaDescribedBy}
      tabIndex={tabIndex}
      className={styles.input}
      value={stringValue}
      readOnly={readOnly}
      disabled={disabled}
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
