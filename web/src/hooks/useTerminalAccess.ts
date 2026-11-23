import { useDeviceId, useMeta } from "../api/queries";

/** Whether this browser may use terminals right now. The server decides; this only avoids asking
 *  when the answer is known:
 *  - `loading`: not known yet
 *  - `ready`: the PC's own browser (always), or another device that is paired while Remote mode is on
 *  - `needs-pairing`: another device, Remote mode on, no paired identity here
 *  - `unavailable`: another device while Remote mode is off */
export type TerminalAccess = "loading" | "ready" | "needs-pairing" | "unavailable";

export function useTerminalAccess(): TerminalAccess {
  const meta = useMeta();
  const deviceId = useDeviceId();
  if (!meta.data) return "loading";
  if (meta.data.is_local) return "ready";
  if (!meta.data.remote_mode.enabled) return "unavailable";
  if (deviceId.isPending) return "loading";
  return deviceId.data ? "ready" : "needs-pairing";
}
