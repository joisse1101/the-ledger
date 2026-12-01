import { useMeta, useSetAutoApprove } from "../../api/queries";
import type { LiveSession } from "../../api/types";
import { useTerminalAccess } from "../../hooks/useTerminalAccess";
import { Switch } from "../Switch";

/** The switch's label, naming the paired device that switched it on (the PC's own switch-on has no owner). */
function autoApproveLabel(session: LiveSession): string {
  if (!session.auto_approve || !session.auto_approve_by) return "Auto-approve";
  return `Auto-approve on (${session.auto_approve_by})`;
}

/** One session's auto-approve in its control view: a switch wherever terminals are usable (the PC,
 *  or a paired device while Remote mode is on - the server applies the same gate), read-only text
 *  on any other device (a switch there could only fail). Shown nowhere until the app has seen a
 *  prompt relayed - without the relay hook it could never act. */
export function AutoApproveControl({ session }: { session: LiveSession | null }) {
  const meta = useMeta();
  const access = useTerminalAccess();
  const setAutoApprove = useSetAutoApprove(session?.session_id ?? "");

  if (!session || !meta.data?.relay_hook_seen) return null;

  if (access !== "ready") {
    if (!session.auto_approve) return null;
    const owner = session.auto_approve_by ? ` (${session.auto_approve_by})` : "";
    return <span className="muted sessions-toolbar-caption">Auto-approve on{owner}</span>;
  }

  return (
    <>
      <Switch
        size="sm"
        checked={session.auto_approve}
        disabled={setAutoApprove.isPending}
        onChange={(checked) => setAutoApprove.mutate(checked)}
        label={autoApproveLabel(session)}
        tooltip="Approve this session's permission prompts automatically. Questions, plans and risky shell commands still wait for you."
      />
      {setAutoApprove.isError && <span className="detail-caption">{setAutoApprove.error.message}</span>}
    </>
  );
}
