import { useEffect, useId, useRef, useState } from "react";
import { useMeta, useRemoteQr } from "../api/queries";
import type { CreatedMcpKey } from "../api/types";
import styles from "./McpKeyDialog.module.css";

/** Shown while no gateway address is known (Remote mode off, or the address not read yet). */
const ADDRESS_PLACEHOLDER = "https://<this PC's address>:<gateway port>";

export interface McpKeyDialogProps {
  /** The freshly created key, or null while the dialog is closed. Held by the parent in state only. */
  created: CreatedMcpKey | null;
  onClose: () => void;
}

/** The one place a new MCP key's value is ever shown. A native `<dialog>` kept mounted (an effect
 *  syncs `created` to `showModal()`/`close()`, as `ConfirmDialog` does). The body is unmounted
 *  when `created` is null, so the value leaves the page once dismissed. Esc, a backdrop click and
 *  Done all call `onClose`. */
export function McpKeyDialog({ created, onClose }: McpKeyDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const open = created !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.root}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault(); // `created` is the parent's to clear
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.body}>
        <h2 id={titleId} className={styles.title}>
          New MCP key
        </h2>
        {created && <KeyBody created={created} />}
        <div className={styles.actions}>
          <button type="button" className="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}

function KeyBody({ created }: { created: CreatedMcpKey }) {
  const meta = useMeta();
  const remoteOn = meta.data?.remote_mode.enabled === true;
  // The sign-in code data holds the access token, so it is read only while this dialog is open and
  // only for its address, which is all that is kept.
  const qr = useRemoteQr(remoteOn);
  const origin = (remoteOn ? qr.data?.addresses[0]?.display_url : undefined) ?? ADDRESS_PLACEHOLDER;
  // The same names the startup message uses, so a stable and a dev copy can both be registered.
  const serverName = meta.data?.instance.role === "stable" ? "ledger" : "ledger-dev";
  const command = `claude mcp add --transport http ${serverName} ${origin}/api/mcp --header "Authorization: Bearer ${created.key}"`;

  return (
    <>
      <p className={styles.note}>
        Key <strong>{created.name}</strong>. It won't be shown again, so copy it now.
      </p>
      <CopyField label="Key" value={created.key} />
      <p className={styles.note}>
        To use it from another device, run this there. Network use needs Remote mode on
        {remoteOn ? "." : ", and it is off now, so this command has a placeholder address."}
      </p>
      <CopyField label="Command" value={command} />
      <p className={styles.note}>
        The other device must trust the gateway's certificate. See the MCP guide.
      </p>
    </>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  function onCopy() {
    navigator.clipboard.writeText(value).then(
      () => {
        setFailed(false);
        setCopied(true);
      },
      () => setFailed(true),
    );
  }

  return (
    <div className={styles.field}>
      <span className={styles.label}>{label}</span>
      <code className={styles.value} aria-label={label}>
        {value}
      </code>
      <button type="button" className="button" aria-label={`Copy ${label.toLowerCase()}`} onClick={onCopy}>
        {copied ? "Copied" : "Copy"}
      </button>
      {failed && <p role="alert" className={styles.error}>Couldn't copy. Select the text and copy it by hand.</p>}
    </div>
  );
}
