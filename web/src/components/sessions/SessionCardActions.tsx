// The session card's actions: Flag and Hand over in its header, the row under it (where the work went,
// Continue and its companions, Copy resume command) and the dialogs they open.

import { useId, useState } from "react";
import { useSessionOrigin } from "../../api/queries";
import type { SessionResponse } from "../../api/types";
import { sessionActions, showsResumeCommand, type SessionAction, type SessionActionId } from "../../lib/sessionActions";
import { HintTip } from "../HintTip";
import { handoverContinue } from "../../lib/continueDialog";
import { ContinueDialog } from "./ContinueDialog";
import { CopyResumeButton, ResumeStatusLine, resumeCommandText, useCopyResume } from "./CopyResumeCommand";
import { FlagDialog } from "./FlagDialog";
import { FollowUpLine, FollowUpRetry } from "./FollowUpLine";
import { useReadHandover } from "./HandoverText";
import { SessionPickerDialog } from "./SessionPickerDialog";

export type CardDialog = "flag" | "hand-over" | "continue" | "link";

export const WORKING_CARD_NOTE = "No resume command while this session is working. It shows once the turn ends.";

function cardActions(data: SessionResponse, isLocal: boolean): SessionAction[] {
  return sessionActions(
    {
      status: data.status,
      live: data.live,
      folder: data.recap?.folder ?? "",
      folderExists: data.recap?.folder_exists ?? false,
      handover: data.handover,
      isLocal,
    },
    "session",
  ).main;
}

export function ActionButton({
  action,
  primary,
  reasonId,
  onPress,
}: {
  action: SessionAction;
  primary?: boolean;
  /** The element that says why it is off. */
  reasonId?: string;
  onPress: () => void;
}) {
  return (
    <HintTip text={action.tip} align="end">
      {(tipId) => (
        <button
          type="button"
          className={primary ? "button button-primary" : "button"}
          disabled={action.off !== undefined}
          data-action={action.id}
          aria-describedby={action.off !== undefined && reasonId ? `${reasonId} ${tipId}` : tipId}
          onClick={onPress}
        >
          {action.label}
        </button>
      )}
    </HintTip>
  );
}

/** Flag and Hand over… beside the title of a session that is not Handed over. */
export function CardHeaderActions({ data, isLocal, onOpen }: { data: SessionResponse; isLocal: boolean; onOpen: (dialog: CardDialog) => void }) {
  const reasonId = useId();
  if (data.status === "handed-over") return null;
  const actions = cardActions(data, isLocal).filter((action) => action.id === "flag" || action.id === "hand-over");
  if (actions.length === 0) return null;
  const off = actions.find((action) => action.off !== undefined)?.off;
  return (
    <div className="session-dialog-actions">
      {actions.map((action) => (
        <ActionButton
          key={action.id}
          action={action}
          reasonId={reasonId}
          onPress={() => onOpen(action.id === "flag" ? "flag" : "hand-over")}
        />
      ))}
      {off && (
        <p id={reasonId} className="session-dialog-reason">
          {off}
        </p>
      )}
    </div>
  );
}

/** The row under the header: where the session's work went, what to do next and Copy resume command. */
export function CardResumeRow({
  data,
  isLocal,
  startOpen,
  onOpen,
}: {
  data: SessionResponse;
  isLocal: boolean;
  /** Open with the handover text showing. */
  startOpen: boolean;
  onOpen: (dialog: CardDialog) => void;
}) {
  const read = useReadHandover(data.session_id, data.handover, startOpen);
  const resume = useCopyResume({
    sessionId: data.session_id,
    folder: data.recap?.folder ?? "",
    folderExists: data.recap?.folder_exists ?? false,
  });
  const reasonId = useId();
  const handedOver = data.status === "handed-over";
  const actions = cardActions(data, isLocal);
  const find = (id: SessionActionId) => actions.find((action) => action.id === id);
  const flag = handedOver ? find("flag") : undefined;
  const next = handedOver ? find("continue") : undefined;
  const link = find("link");
  const canResume = showsResumeCommand(data);
  const reasons = [...new Set([next?.off, link?.off].filter(Boolean))];

  return (
    <div className="resume-row">
      <FollowUpLine links={data.follow_up} seeTrail />
      <div className="resume-actions">
        {flag && <ActionButton action={flag} onPress={() => onOpen("flag")} />}
        {next && <ActionButton action={next} primary reasonId={reasonId} onPress={() => onOpen("continue")} />}
        {link && <ActionButton action={link} reasonId={reasonId} onPress={() => onOpen("link")} />}
        {read.button}
        {data.recap && canResume && (
          <div className="resume-copy">
            <CopyResumeButton resume={resume} />
            <ResumeStatusLine resume={resume} />
          </div>
        )}
      </div>
      {reasons.length > 0 && (
        <p id={reasonId} className="detail-caption">
          {reasons.join(" ")}
        </p>
      )}
      {next && next.off === undefined && <p className="detail-caption">Next: press Continue and choose where to carry on.</p>}
      {data.recap && !canResume && <p className="detail-caption">{WORKING_CARD_NOTE}</p>}
      {/* With no clipboard there is nothing else to read the command from. */}
      {resume.failed && (
        <pre className="resume-command" aria-label="Command that Copy resume command copies">
          {resumeCommandText(resume.folder, resume.sessionId)}
        </pre>
      )}
      <FollowUpRetry sessionId={data.session_id} handover={data.handover} canAct={isLocal} />
      {read.text}
    </div>
  );
}

/** The dialog one of those buttons opened. */
export function CardDialogs({ data, dialog, onClose }: { data: SessionResponse; dialog: CardDialog; onClose: () => void }) {
  const origin = useSessionOrigin(data.session_id);
  const followUp = handoverContinue(data.handover, origin?.project ?? "");
  // Kept from the opening: linking closes the follow-up, and the picker still has its result to show.
  const [linkId] = useState(followUp?.id);
  if (dialog === "continue") return followUp && <ContinueDialog followUp={followUp} onClose={onClose} />;
  if (dialog === "link") return linkId === undefined ? null : <SessionPickerDialog followUpId={linkId} onClose={onClose} />;
  return (
    <FlagDialog
      source={{
        type: "session",
        sessionId: data.session_id,
        session: {
          status: data.status,
          status_label: data.status_label,
          title: data.recap?.title || data.session_id,
          project: origin?.project,
          branch: origin?.branch,
        },
      }}
      initialChoice={dialog === "hand-over" ? "handover" : undefined}
      onClose={onClose}
    />
  );
}
