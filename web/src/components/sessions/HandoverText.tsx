import { useHandover } from "../../api/queries";
import { clock } from "../../lib/timeline";

/** Reads a handover: the latest of a session, or the one saved under `file`. Read-only. */
export function HandoverText({
  sessionId,
  handover,
  file = "",
}: {
  sessionId: string;
  handover: { created_at?: string; pointer: string };
  /** The handover's file name, to read an older one; empty reads the latest. */
  file?: string;
}) {
  const query = useHandover(sessionId, true, file);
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
