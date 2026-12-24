import { useState, type ReactNode } from "react";
import { HintTip } from "../HintTip";
import { useHandover } from "../../api/queries";
import { clock } from "../../lib/timeline";

/** Reads a session's latest handover. Read-only. */
function HandoverText({ sessionId, handover }: { sessionId: string; handover: { created_at?: string; pointer: string } }) {
  const query = useHandover(sessionId, true);
  if (query.isPending) return <p className="lg-hint">Loading the handover…</p>;
  if (query.isError) return <p className="lg-hint">The handover could not be loaded.</p>;
  const written = query.data.created_at ?? handover.created_at;
  return (
    <section className="lg-hosec" aria-label="Handover">
      <div className="lg-ho-top">
        <h4>Handover, written {written ? clock(written) : "earlier"} by the Ledger</h4>
        <span className="lg-by">
          {handover.pointer && <code>{handover.pointer} · </code>}
          read-only here
        </span>
      </div>
      <pre className="lg-ho" aria-label="Handover text">
        {query.data.text}
      </pre>
    </section>
  );
}

/** The Read handover button and the read-only text it opens, for a card that shows the button next to Copy
 *  resume prompt and the text lower down. `startOpen` opens it at once (a row's Read handover link). */
export function useReadHandover(
  sessionId: string,
  handover: { created_at?: string; pointer: string } | null | undefined,
  startOpen = false,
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
          <button type="button" className="button lg-quiet" aria-expanded={open} aria-describedby={tipId} onClick={toggle}>
            <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
            {open ? "Hide handover" : "Read handover"}
          </button>
        )}
      </HintTip>
    ),
    text: open ? <HandoverText sessionId={sessionId} handover={handover} /> : null,
  };
}
