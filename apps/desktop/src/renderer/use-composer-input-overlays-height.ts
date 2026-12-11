import { useCallback, useLayoutEffect, useState } from "react";

/**
 * Measures the live height of `.composer-input-overlays` so the Feed and its
 * scroll-jump button can reserve matching clearance via `--composer-input-overlays-height`.
 */
export function useComposerInputOverlaysHeight() {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);

  const ref = useCallback((node: HTMLDivElement | null) => {
    setElement(node);
  }, []);

  useLayoutEffect(() => {
    if (!element) {
      setHeight(0);
      return;
    }
    const updateHeight = () => {
      const next = Math.ceil(element.getBoundingClientRect().height);
      setHeight((current) => (current === next ? current : next));
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return { ref, height };
}
