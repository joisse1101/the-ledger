import { useEffect, useRef, useState, type ReactNode } from "react";
import { HintTip } from "../HintTip";
import { useHandover } from "../../api/queries";
import { clock } from "../../lib/timeline";

/** Reads a session's latest handover. Read-only. With `onHide` it was opened from a menu: it takes the
 *  focus, and its Hide button and Escape close it. */
function HandoverText({
  sessionId,
  handover,
  onHide,
}: {
  sessionId: string;
  handover: { created_at?: string; pointer: string };
  onHide?: () => void;
}) {
  const query = useHandover(sessionId, true);
  const sectionRef = useRef<HTMLElement>(null);
  const takesFocus = onHide !== undefined;
  useEffect(() => {
    if (takesFocus) sectionRef.current?.focus();
  }, [takesFocus]);
  const written = query.data?.created_at ?? handover.created_at;
  return (
    <section
      ref={sectionRef}
      className="lg-hosec"
      aria-label="Handover"
      tabIndex={takesFocus ? -1 : undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !onHide) return;
        event.preventDefault();
        event.stopPropagation();
        onHide();
      }}
    >
      <div className="lg-ho-top">
        <h4>Handover, written {written ? clock(written) : "earlier"} by the Ledger</h4>
        <span className="lg-by">
          {handover.pointer && <code>{handover.pointer} · </code>}
          read-only here
        </span>
        {onHide && (
          <HintTip text="Closes the handover note. Nothing changes." align="end">
            {(tipId) => (
              <button type="button" className="button" aria-describedby={tipId} onClick={onHide}>
                Hide
              </button>
            )}
          </HintTip>
        )}
      </div>
      {query.isPending && <p className="lg-hint">Loading the handover…</p>}
      {query.isError && <p className="lg-hint">The handover could not be loaded.</p>}
      {query.data && (
        <pre className="lg-ho" aria-label="Handover text">
          {query.data.text}
        </pre>
      )}
    </section>
  );
}

/** The Read handover button and the read-only text it opens, for a card that shows the button next to Copy
 *  resume prompt and the text lower down. `startOpen` opens it at once (a row's Read handover link). */
export function useReadHandover(
  sessionId: string,
  handover: { created_at?: string; pointer: string } | null | undefined,
  startOpen = false,
  /** Given where the note is opened from a menu: it can then be closed on itself, and this puts the focus back. */
  returnFocus?: () => void,
): { button: ReactNode; text: ReactNode; open: boolean; toggle: () => void } {
  const [open, setOpen] = useState(startOpen);
  const toggle = () => setOpen((was) => !was);
  if (!handover) return { button: null, text: null, open: false, toggle };
  return {
    open,
    toggle,
    button: (
      <HintTip text="Opens the handover note. Nothing changes.">
        {(tipId) => (
          <button type="button" className="button" aria-expanded={open} aria-describedby={tipId} onClick={toggle}>
            {open ? "Hide handover" : "Read handover"}
          </button>
        )}
      </HintTip>
    ),
    text: open ? (
      <HandoverText
        sessionId={sessionId}
        handover={handover}
        onHide={
          returnFocus &&
          (() => {
            setOpen(false);
            returnFocus();
          })
        }
      />
    ) : null,
  };
}
