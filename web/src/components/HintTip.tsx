import { useId, type ReactNode } from "react";
import styles from "./HintTip.module.css";

/** A tooltip on a button or link that already has its own words, shown on hover and keyboard focus.
 *  `children` draws the control and takes the id to set as its `aria-describedby`. (`Tooltip` is the
 *  other kind: its own "?" button.) */
export function HintTip({
  text,
  align = "start",
  children,
}: {
  text: string;
  /** Which edge of the control the bubble lines up with. */
  align?: "start" | "end";
  children: (describedBy: string) => ReactNode;
}) {
  const id = useId();
  return (
    <span className={styles.wrap}>
      {children(id)}
      <span id={id} role="tooltip" className={align === "end" ? `${styles.bubble} ${styles.end}` : styles.bubble}>
        {text}
      </span>
    </span>
  );
}
