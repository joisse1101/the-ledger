import styles from "./ViewTabs.module.css";

export type SessionView = "chat" | "split" | "changes";

interface Props {
  /** The view shown (Split is never passed below the wide class). */
  view: SessionView;
  /** The wide class: only there is Split offered. */
  wide: boolean;
  /** How many files changed; the badge is omitted at 0. */
  count: number;
  onChange: (view: SessionView) => void;
}

const TABS: { view: SessionView; label: string }[] = [
  { view: "chat", label: "Chat" },
  { view: "split", label: "Split" },
  { view: "changes", label: "Changes" },
];

/** The Chat, Split (wide class only) and Changes tabs of an open session. */
export function ViewTabs({ view, wide, count, onChange }: Props) {
  return (
    <div className={styles.tabs} role="tablist" aria-label="Session view">
      {TABS.filter((tab) => wide || tab.view !== "split").map((tab) => (
        <button
          key={tab.view}
          type="button"
          role="tab"
          id={`view-tab-${tab.view}`}
          aria-selected={view === tab.view}
          className={styles.tab}
          onClick={() => onChange(tab.view)}
        >
          {tab.label}
          {tab.view === "changes" && count > 0 && (
            <span className={styles.badge} aria-label={`${count} changed ${count === 1 ? "file" : "files"}`}>
              {count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
