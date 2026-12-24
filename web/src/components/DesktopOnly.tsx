import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useViewportClass } from "../hooks/useViewportClass";
import { parseView } from "../lib/sessionFilters";
import { HintTip } from "./HintTip";
import styles from "./DesktopOnly.module.css";

interface DesktopOnlyProps {
  /** The page's name, as it appears in the notice heading. */
  title: string;
  /** The Sessions page: its Follow-ups view is shown in a narrow window too, and the notice of its
   *  other views links there. */
  followUps?: boolean;
  children: ReactNode;
}

/** Renders its children, except in a narrow window, where it shows a notice instead. The
 *  children are not mounted then, so the page behind it fetches nothing. */
export function DesktopOnly({ title, followUps = false, children }: DesktopOnlyProps) {
  const narrow = useViewportClass() === "narrow";
  const [params] = useSearchParams();
  if (!narrow || (followUps && parseView(params) === "followups")) return <>{children}</>;

  return (
    <section>
      <h1>{title} is desktop only</h1>
      <p className={styles.hint}>Reopen this page on a desktop to view it.</p>
      <div className={styles.links}>
        <Link to="/" className={styles.back}>Back to Live sessions</Link>
        {followUps && (
          <HintTip text="Opens your follow-ups.">
            {(tipId) => (
              <Link to="/sessions?view=followups" className={`button button-primary ${styles.open}`} aria-describedby={tipId}>
                Open Follow-ups
              </Link>
            )}
          </HintTip>
        )}
      </div>
    </section>
  );
}
