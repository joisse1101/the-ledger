// Stands in for react/jsx-runtime in the design-system bundle, so the bundle needs only
// window.React (React 19 ships no browser global for the runtime, and previews load React 18).
import { createElement, Fragment, type ElementType, type Key } from "react";

export { Fragment };

export function jsx(type: ElementType, props: Record<string, unknown>, key?: Key) {
  return createElement(type, key === undefined ? props : { ...props, key });
}

export const jsxs = jsx;
