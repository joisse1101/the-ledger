import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./HintTip.module.css";

const ALIGN_CLASSES = { start: "", end: styles.end, "wide-end": styles.wideEnd };

/** Set on a control that was given the focus back, so that its bubble does not open over the page. */
const QUIET = "data-quiet-tip";

/** Gives a control the focus without opening its bubble. */
export function focusWithoutTip(control: HTMLElement | null | undefined): void {
  control?.setAttribute(QUIET, "");
  control?.focus();
}

const EDGE = 8;
const GAP = 4;

/** Fixes an open bubble to the window, below its control or above where there is no room, so that no
 *  scrolling parent cuts it off. A control scrolled out of that parent gets none. */
function place(wrap: HTMLElement): void {
  const bubble = wrap.querySelector<HTMLElement>(':scope > [role="tooltip"]');
  if (!bubble) return;
  Object.assign(bubble.style, { position: "fixed", top: "0px", left: "0px", right: "auto", visibility: "" });
  const at = wrap.getBoundingClientRect();
  const size = bubble.getBoundingClientRect();
  const below = at.bottom + GAP;
  const top = below + size.height + EDGE <= window.innerHeight ? below : at.top - GAP - size.height;
  const left = Math.max(EDGE, Math.min(at.left, window.innerWidth - size.width - EDGE));
  let parent = wrap.parentElement;
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
  const view = parent?.getBoundingClientRect();
  const hidden = !!view && (at.bottom <= view.top || at.top >= view.bottom);
  Object.assign(bubble.style, { top: `${top}px`, left: `${left}px`, visibility: hidden ? "hidden" : "" });
}

/** A tooltip on a button or link that already has its own words, shown on hover and keyboard focus.
 *  `children` draws the control and takes the id to set as its `aria-describedby`. (`Tooltip` is the
 *  other kind: its own "?" button.) */
export function HintTip({
  text,
  align = "start",
  hidden = false,
  floating = false,
  children,
}: {
  text: string;
  /** Which edge of the control the bubble lines up with; "wide-end" is the end on a wide screen only. */
  align?: "start" | "end" | "wide-end";
  /** Keeps the bubble off the screen, where it would cover what the control just said. It is still read.
   *  Once lifted, the bubble stays away while the control keeps the focus, until it leaves or the pointer returns. */
  hidden?: boolean;
  /** For a control inside a scrolling box, which would cut the bubble off: it is fixed to the window. */
  floating?: boolean;
  children: (describedBy: string) => ReactNode;
}) {
  const id = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const wasHidden = useRef(hidden);
  // A panel or menu that closes with the focus on its button would open the bubble over the page again.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (wasHidden.current && !hidden && wrapRef.current?.contains(active)) active?.setAttribute(QUIET, "");
    wasHidden.current = hidden;
  }, [hidden]);
  // The control moves when its box scrolls while the bubble is open.
  useEffect(() => {
    if (!floating) return;
    const follow = () => {
      const wrap = wrapRef.current;
      if (wrap?.matches(":hover, :focus-within")) place(wrap);
    };
    document.addEventListener("scroll", follow, true);
    return () => document.removeEventListener("scroll", follow, true);
  }, [floating]);
  const show = floating ? () => wrapRef.current && place(wrapRef.current) : undefined;
  const speakAgain = () => wrapRef.current?.querySelector(`[${QUIET}]`)?.removeAttribute(QUIET);
  return (
    <span ref={wrapRef} className={styles.wrap} onBlur={speakAgain}
      onFocus={show}
      onPointerEnter={() => {
        speakAgain();
        show?.();
      }}
    >
      {children(id)}
      <span id={id} role="tooltip" className={[styles.bubble, ALIGN_CLASSES[align], hidden && styles.hidden].filter(Boolean).join(" ")}>
        {text}
      </span>
    </span>
  );
}
