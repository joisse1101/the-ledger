// Try again after a failed handover: what the flag dialog opens with. The run keeps its note and point
// until the Ledger restarts; a message or checkpoint point becomes that source again when its text loads.

import { apiFetch } from "../api/client";
import { roleLabel } from "../components/sessions/MessagesSection";
import type { Checkpoint, HandoverPoint, SessionMessagesPage, TimelineCard } from "../api/types";
import type { FlagPrefill, FlagSessionInfo, FlagSource } from "./flagDialog";

async function sourceAt(card: TimelineCard, session: FlagSessionInfo, point: HandoverPoint): Promise<FlagSource | null> {
  const sessionId = card.session_id;
  const base = `/api/sessions/${encodeURIComponent(sessionId)}`;
  if ("started" in point) {
    return { type: "checkpoint", sessionId, session, checkpointId: null, time: card.started_at, text: card.why, label: "Started" };
  }
  if ("message_index" in point) {
    const page = await apiFetch<SessionMessagesPage>(`${base}/messages?offset=${point.message_index}&limit=1`);
    const message = page.messages?.find((m) => m.index === point.message_index);
    if (!message) return null;
    return { type: "message", sessionId, session, index: message.index, role: roleLabel(message), time: message.time, text: message.text };
  }
  const { checkpoints } = await apiFetch<{ checkpoints: Checkpoint[] }>(`${base}/checkpoints`);
  const found = checkpoints?.find((c) => c.id === point.checkpoint_id);
  if (!found) return null;
  const label = found.source === "session" ? "Note from the session" : "Checkpoint";
  return { type: "checkpoint", sessionId, session, checkpointId: found.id, time: found.created_at, text: found.summary, label };
}

/** The source and the prefilled choice of a retry. With no handover run left (the Ledger restarted) it is
 *  the whole session with an empty note; a point whose text cannot be loaded is kept on the whole session. */
export async function handoverRetry(card: TimelineCard, session: FlagSessionInfo): Promise<[FlagSource, FlagPrefill]> {
  const request = card.claude?.run?.action === "handover" ? card.claude.run.request : undefined;
  const whole: FlagSource = { type: "session", sessionId: card.session_id, session };
  const prefill: FlagPrefill = { initialChoice: "handover", initialNote: request?.note };
  if (!request?.point) return [whole, prefill];
  try {
    const source = await sourceAt(card, session, request.point);
    if (source) return [source, prefill];
  } catch {
    // The text could not be loaded: the point is still sent with the whole session.
  }
  return [whole, { ...prefill, initialPoint: request.point }];
}
