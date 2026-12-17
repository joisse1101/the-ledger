import { useRef, type KeyboardEvent } from "react";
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
  const tabs = TABS.filter((tab) => wide || tab.view !== "split");
  const buttons = useRef(new Map<SessionView, HTMLButtonElement>());

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1;
    let target: number;
    if (event.key === "ArrowRight") target = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") target = index === 0 ? last : index - 1;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = last;
    else return;
    event.preventDefault();
    const next = tabs[target].view;
    buttons.current.get(next)?.focus();
    onChange(next);
  }

  return (
    <div className={styles.tabs} role="tablist" aria-label="Session view">
      {tabs.map((tab, index) => (
        <button
          key={tab.view}
          type="button"
          role="tab"
          id={`view-tab-${tab.view}`}
          aria-selected={view === tab.view}
          tabIndex={view === tab.view ? 0 : -1}
          ref={(element) => {
            if (element) buttons.current.set(tab.view, element);
            else buttons.current.delete(tab.view);
          }}
          onKeyDown={(event) => onKeyDown(event, index)}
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
