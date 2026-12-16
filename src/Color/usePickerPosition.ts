import React from 'react';

export default function usePickerPosition(anchor: DOMRect) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [style, setStyle] = React.useState<React.CSSProperties>({});
  const { left, top, bottom } = anchor;
  React.useLayoutEffect(() => {
    const popup = ref.current!;
    const place = () => {
      const { width, height } = popup.getBoundingClientRect();
      const above = top - 8 >= height || top > window.innerHeight - bottom;
      setStyle({
        left: Math.max(8, Math.min(left, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(above ? top - height : bottom, window.innerHeight - height - 8)),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(popup);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [left, top, bottom]);
  return { ref, style };
}
