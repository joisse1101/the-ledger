import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { deviceAuth } from "../../api/deviceAuth";
import styles from "../../pages/Terminals.module.css";

type Phase =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "waiting"; code: string }
  | { kind: "ended"; outcome: "rejected" | "expired" }
  | { kind: "failed"; message: string };

const ENDED_TEXT = {
  rejected: "The PC rejected this request.",
  expired: "The request expired after ten minutes without an answer.",
};

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** Pairs this device: names it, makes its key, and waits while the PC compares the short code and
 *  approves. `onPaired` runs once the PC approves. */
export function PairingFlow({ onPaired }: { onPaired: () => void }) {
  const nameId = useId();
  const codeCaptionId = useId();
  const [name, setName] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const controller = useRef<AbortController | null>(null);

  // Leaving the page stops the polling (the request itself stays pending on the PC until it expires).
  useEffect(() => () => controller.current?.abort(), []);

  async function begin(event: FormEvent) {
    event.preventDefault();
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setPhase({ kind: "starting" });
    try {
      const pairing = await deviceAuth.requestPairing(name.trim());
      if (current.signal.aborted) return;
      setPhase({ kind: "waiting", code: pairing.shortCode });
      const outcome = await deviceAuth.waitForApproval(pairing.id, current.signal);
      if (outcome === "approved") onPaired();
      else setPhase({ kind: "ended", outcome });
    } catch (error) {
      if (isAbort(error)) return;
      setPhase({ kind: "failed", message: error instanceof Error ? error.message : "Something went wrong." });
    }
  }

  if (phase.kind === "waiting") {
    return (
      <div aria-live="polite">
        <p>
          Waiting for the PC. Open <strong>Terminals → Devices</strong> on the PC and check that it shows this code,
          then approve.
        </p>
        <figure className={styles.codeBlock} aria-labelledby={codeCaptionId}>
          <figcaption id={codeCaptionId} className={styles.codeCaption}>
            Pairing code
          </figcaption>
          <p className={styles.code}>{phase.code}</p>
        </figure>
        <p className={styles.hint}>The request expires after ten minutes.</p>
      </div>
    );
  }

  return (
    <form className={styles.formBlock} onSubmit={(event) => void begin(event)}>
      <p>
        This device isn't paired yet. Pair it once and the PC remembers it. Name it so you can tell it apart from your
        other devices.
      </p>
      <label className={styles.label} htmlFor={nameId}>
        Device name
      </label>
      <div className={styles.form}>
        <input
          id={nameId}
          className={styles.field}
          placeholder="Phone"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button type="submit" className="button button-primary" disabled={!name.trim() || phase.kind === "starting"}>
          {phase.kind === "starting" ? "Requesting…" : "Request pairing"}
        </button>
      </div>
      {phase.kind === "ended" && (
        <p role="alert" className={styles.error}>
          {ENDED_TEXT[phase.outcome]}
        </p>
      )}
      {phase.kind === "failed" && (
        <p role="alert" className={styles.error}>
          Couldn't pair: {phase.message}
        </p>
      )}
    </form>
  );
}
