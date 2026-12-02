import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { NotPairedError } from "../api/deviceAuth";
import {
  keys,
  useApprovePairing,
  useDeviceId,
  useDevices,
  useMeta,
  useRejectPairing,
  useRemoveThisDevice,
  useRevokeDevice,
  useTerminals,
} from "../api/queries";
import type { Device, PairRequest } from "../api/types";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { PairingFlow } from "../components/terminals/PairingFlow";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { formatDateTime } from "../lib/format";
import styles from "./Terminals.module.css";

const MS_PER_SECOND = 1000;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

/** Device times are POSIX seconds; the shared formatter takes ISO strings. */
function formatSeconds(seconds: number): string {
  return formatDateTime(new Date(seconds * MS_PER_SECOND).toISOString());
}

/** The paired devices. The PC also sees pending pairing requests and decides them; another device
 *  sees the list and may remove itself, or - when it isn't paired - runs the pairing flow. */
export function DevicesPage() {
  const client = useQueryClient();
  const access = useTerminalAccess();
  const ready = access === "ready";
  const isLocal = useMeta().data?.is_local === true;
  const ownId = useDeviceId().data ?? null;
  const devices = useDevices(ready);
  const sessions = useTerminals(ready);
  const approve = useApprovePairing();
  const reject = useRejectPairing();
  const revoke = useRevokeDevice();
  const removeSelf = useRemoveThisDevice();
  const [toRevoke, setToRevoke] = useState<Device | null>(null);
  const [removing, setRemoving] = useState(false);

  // The server refused this device's proof: its pairing is gone, so show the pairing flow.
  const unpaired = devices.error instanceof NotPairedError;
  useEffect(() => {
    if (unpaired) void client.invalidateQueries({ queryKey: keys.deviceId });
  }, [unpaired, client]);

  if (access === "loading") return null;
  if (access === "needs-pairing") {
    return <PairingFlow onPaired={() => void client.invalidateQueries({ queryKey: keys.deviceId })} />;
  }

  const labelOf = (id: string) => sessions.data?.sessions.find((session) => session.id === id)?.label ?? id;
  const pending: PairRequest[] = (devices.data?.pending ?? []).filter((request) => request.status === "pending");
  const paired = devices.data?.devices ?? [];

  return (
    <>
      {isLocal && (
        <>
          <h2 className={styles.sectionTitle}>Pairing requests</h2>
          {pending.length === 0 && <p className={styles.empty}>No device is asking to pair.</p>}
          {pending.length > 0 && (
            <ul className={styles.list} aria-label="Pairing requests">
              {pending.map((request) => (
                <li key={request.id} className={styles.row}>
                  <div className={styles.meta}>
                    <span className={styles.name}>{request.name}</span>
                    <figure className={styles.codeBlock} aria-labelledby={`pairing-code-${request.id}`}>
                      <figcaption id={`pairing-code-${request.id}`} className={styles.codeCaption}>
                        Pairing code
                      </figcaption>
                      <p className={styles.code}>{request.short_code}</p>
                    </figure>
                    <span className={styles.detail}>Approve only if the device shows the same code.</span>
                  </div>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={approve.isPending}
                      onClick={() => approve.mutate(request.id)}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={reject.isPending}
                      onClick={() => reject.mutate(request.id)}
                    >
                      Reject
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {(approve.isError || reject.isError) && (
            <p role="alert" className={styles.error}>
              {messageOf(approve.error ?? reject.error)}
            </p>
          )}
        </>
      )}

      <h2 className={styles.sectionTitle}>Paired devices</h2>
      {devices.isError && !unpaired && (
        <p role="alert" className={styles.error}>
          Couldn't load the devices: {messageOf(devices.error)}
        </p>
      )}
      {devices.isSuccess && paired.length === 0 && <p className={styles.empty}>No device is paired.</p>}
      {paired.length > 0 && (
        <ul className={styles.list} aria-label="Paired devices">
          {paired.map((device) => {
            const isThis = !isLocal && device.id === ownId;
            return (
              <li key={device.id} className={styles.row}>
                <div className={styles.meta}>
                  <span className={styles.name}>
                    {device.name}
                    {isThis && " (this device)"}
                  </span>
                  <span className={styles.detail}>
                    Paired {formatSeconds(device.paired_at)} · Last seen {formatSeconds(device.last_seen)} ·{" "}
                    {device.sessions.length > 0
                      ? `Connected to ${device.sessions.map(labelOf).join(", ")}`
                      : "Not connected"}
                  </span>
                </div>
                <div className={styles.actions}>
                  {isLocal && (
                    <button
                      type="button"
                      className="button button-danger"
                      aria-label={`Revoke ${device.name}`}
                      onClick={() => setToRevoke(device)}
                    >
                      Revoke
                    </button>
                  )}
                  {isThis && (
                    <button type="button" className="button button-danger" onClick={() => setRemoving(true)}>
                      Remove this device
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={toRevoke !== null}
        title="Revoke this device?"
        confirmLabel="Revoke"
        pending={revoke.isPending}
        error={revoke.isError ? messageOf(revoke.error) : null}
        onConfirm={() => toRevoke && revoke.mutate(toRevoke.id, { onSuccess: () => setToRevoke(null) })}
        onCancel={() => {
          setToRevoke(null);
          revoke.reset();
        }}
      >
        {toRevoke?.name} loses its terminals at once and must pair again. The sessions it had open keep running.
      </ConfirmDialog>

      <ConfirmDialog
        open={removing}
        title="Remove this device?"
        confirmLabel="Remove"
        pending={removeSelf.isPending}
        error={removeSelf.isError ? messageOf(removeSelf.error) : null}
        onConfirm={() => removeSelf.mutate(undefined, { onSuccess: () => setRemoving(false) })}
        onCancel={() => {
          setRemoving(false);
          removeSelf.reset();
        }}
      >
        This device will be unpaired and must pair again to use terminals.
      </ConfirmDialog>
    </>
  );
}
