import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { HintTip } from "./HintTip";
import styles from "./ActionsMenu.module.css";

export interface MenuItem {
  id: string;
  label: string;
  /** What comes next. */
  hint: ReactNode;
  /** Why it cannot be used now: the item stays focusable and shows this instead of the hint. */
  off?: string;
  /** Leaves the menu open, so the item can show what happened. */
  keepOpen?: boolean;
  onSelect?: () => void;
}

const TIP = "Lists the actions for this session. Nothing happens until you choose one.";
/** Room kept between the menu and the edge of the window, in px. */
const EDGE = 8;

/** Only one menu is open at a time: opening one closes the last. */
let closeOpenMenu: (() => void) | null = null;

/** Where the panel goes: fixed to the window, so no table or card that hides overflow can cut it off, on
 *  the side of the button with more room, and no taller than that room. */
export function menuPosition(
  button: { top: number; bottom: number; right: number },
  panel: { width: number; height: number },
  view: { width: number; height: number },
): CSSProperties {
  const below = view.height - button.bottom - EDGE;
  const above = button.top - EDGE;
  const downwards = below >= panel.height || below >= above;
  const left = Math.max(EDGE, Math.min(button.right - panel.width, view.width - panel.width - EDGE));
  return {
    left,
    maxHeight: Math.max(0, downwards ? below : above),
    ...(downwards ? { top: button.bottom } : { bottom: view.height - button.top }),
  };
}

/** A "…" button that opens a menu of actions (the menu button pattern): arrow keys, Home and End move,
 *  Enter chooses, Escape, Tab and a press outside close. The focus is back on the button before an item's
 *  action runs, so a dialog it opens gives the focus back to the button. */
export function ActionsMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /** Which item takes the focus as the menu opens. */
  const startRef = useRef<"first" | "last">("first");
  const id = useId();

  const itemsIn = () => [...(panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  function show(start: "first" | "last") {
    startRef.current = start;
    setOpen(true);
  }

  function close(focusButton: boolean) {
    if (focusButton) buttonRef.current?.focus();
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const shut = () => setOpen(false);
    closeOpenMenu?.();
    closeOpenMenu = shut;
    const outside = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) shut();
    };
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      if (closeOpenMenu === shut) closeOpenMenu = null;
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const button = buttonRef.current;
      const panel = panelRef.current;
      if (!button || !panel) return;
      setStyle(
        menuPosition(
          button.getBoundingClientRect(),
          { width: panel.offsetWidth, height: panel.scrollHeight },
          { width: document.documentElement.clientWidth, height: window.innerHeight },
        ),
      );
    }
    place();
    const all = itemsIn();
    (startRef.current === "last" ? all[all.length - 1] : all[0])?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  function onMenuKey(event: React.KeyboardEvent) {
    const all = itemsIn();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to: Record<string, number> = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    };
    if (event.key in to) {
      event.preventDefault();
      all[to[event.key]]?.focus();
    } else if (event.key === "Escape") {
      // Not the dialog or page around it as well.
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      // The browser then moves on from the button.
      close(true);
    }
  }

  function choose(item: MenuItem) {
    if (item.off !== undefined) return;
    if (!item.keepOpen) close(true);
    item.onSelect?.();
  }

  return (
    // A menu sits in a row that opens its session when clicked; nothing here must.
    <div
      ref={rootRef}
      className={styles.root}
      onClick={(event) => event.stopPropagation()}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
    >
      <HintTip text={TIP} align="end" hidden={open}>
        {(tipId) => (
          <button
            ref={buttonRef}
            type="button"
            className={`icon-button ${styles.button}`}
            aria-label={label}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-describedby={tipId}
            onClick={() => (open ? close(true) : show("first"))}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                show(event.key === "ArrowUp" ? "last" : "first");
              } else if (event.key === "Escape" && open) {
                event.preventDefault();
                event.stopPropagation();
                close(true);
              }
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          </button>
        )}
      </HintTip>
      {open && (
        <div ref={panelRef} id={id} role="menu" aria-label={label} className={styles.panel} style={style} onKeyDown={onMenuKey}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={styles.item}
              aria-disabled={item.off !== undefined || undefined}
              aria-labelledby={`${id}-${item.id}-label`}
              aria-describedby={`${id}-${item.id}-hint`}
              onClick={() => choose(item)}
            >
              <span id={`${id}-${item.id}-label`}>{item.label}</span>
              <small id={`${id}-${item.id}-hint`}>{item.off ?? item.hint}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
