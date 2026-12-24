// The Timeline card's handover lines, until the card is reworked.

import type { HandoverView, SessionFollowUp } from "../../api/types";
import { FollowUpLine, FollowUpRetry } from "./FollowUpLine";

export function HandoverIssueLine({
  sessionId,
  handover,
  links,
  canAct,
}: {
  sessionId: string;
  handover: HandoverView | null;
  links: SessionFollowUp | undefined;
  canAct: boolean;
}) {
  return (
    <>
      <FollowUpRetry sessionId={sessionId} handover={handover} canAct={canAct} />
      <FollowUpLine links={links} />
    </>
  );
}
