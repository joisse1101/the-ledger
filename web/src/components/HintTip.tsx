import { useId, type ReactNode } from "react";
import styles from "./HintTip.module.css";

const ALIGN_CLASSES = { start: "", end: styles.end, "wide-end": styles.wideEnd };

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
  /** Keeps the bubble off the screen, where it would cover what the control just said. It is still read. */
  hidden?: boolean;
  children: (describedBy: string) => ReactNode;
}) {
  const id = useId();
  return (
    <span className={styles.wrap}>
      {children(id)}
      <span id={id} role="tooltip" className={[styles.bubble, ALIGN_CLASSES[align], hidden && styles.hidden].filter(Boolean).join(" ")}>
        {text}
      </span>
    </span>
  );
}
