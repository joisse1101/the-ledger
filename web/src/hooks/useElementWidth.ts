import { useLayoutEffect, useState, type RefObject } from "react";

/** The element's current content width in px, kept current as it resizes. `null` until the first
 *  measurement, so a caller can tell "not measured yet" from a real width. */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}
