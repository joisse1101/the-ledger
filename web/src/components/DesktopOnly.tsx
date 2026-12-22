import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useViewportClass } from "../hooks/useViewportClass";
import styles from "./DesktopOnly.module.css";

interface DesktopOnlyProps {
  /** The page's name, as it appears in the notice heading. */
  title: string;
  children: ReactNode;
}

/** Renders its children, except in a narrow window, where it shows a notice instead. The
 *  children are not mounted then, so the page behind it fetches nothing. */
export function DesktopOnly({ title, children }: DesktopOnlyProps) {
  if (useViewportClass() !== "narrow") return <>{children}</>;

  return (
    <section>
      <h1>{title} is desktop only</h1>
      <p className={styles.hint}>Reopen this page on a desktop to view it.</p>
      <Link to="/" className={styles.back}>Back to Live sessions</Link>
    </section>
  );
}
