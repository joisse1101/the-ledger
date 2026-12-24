import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./HintTip.module.css";

const ALIGN_CLASSES = { start: "", end: styles.end, "wide-end": styles.wideEnd };

/** Set on a control that was given the focus back, so that its bubble does not open over the page. */
const QUIET = "data-quiet-tip";

/** Gives a control the focus without opening its bubble. */
export function focusWithoutTip(control: HTMLElement | null | undefined): void {
  control?.setAttribute(QUIET, "");
  control?.focus();
}

/** A tooltip on a button or link that already has its own words, shown on hover and keyboard focus.
 *  `children` draws the control and takes the id to set as its `aria-describedby`. (`Tooltip` is the
 *  other kind: its own "?" button.) */
export function HintTip({
  text,
  align = "start",
  hidden = false,
  children,
}: {
  text: string;
  /** Which edge of the control the bubble lines up with; "wide-end" is the end on a wide screen only. */
  align?: "start" | "end" | "wide-end";
  /** Keeps the bubble off the screen, where it would cover what the control just said. It is still read.
   *  Once lifted, the bubble stays away while the control keeps the focus, until it leaves or the pointer returns. */
  hidden?: boolean;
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
  const speakAgain = () => wrapRef.current?.querySelector(`[${QUIET}]`)?.removeAttribute(QUIET);
  return (
    <span ref={wrapRef} className={styles.wrap} onBlur={speakAgain} onPointerEnter={speakAgain}>
      {children(id)}
      <span id={id} role="tooltip" className={[styles.bubble, ALIGN_CLASSES[align], hidden && styles.hidden].filter(Boolean).join(" ")}>
        {text}
      </span>
    </span>
  );
}
