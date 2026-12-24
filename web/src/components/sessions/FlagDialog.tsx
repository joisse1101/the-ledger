import { useEffect, useId, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, NetworkError } from "../../api/client";
import {
  useClaudeEstimate,
  useDraftIssue,
  useFlagCheckpoint,
  useFlagMessage,
  useFlagNote,
  useFlagSession,
  useHandoverRun,
  useRefreshAfterClaudeRun,
  useRepoTargets,
  useSessionOrigin,
  useStartClaudeRun,
  useWriteIssue,
} from "../../api/queries";
import type { ClaudeRun, FlagKind, GithubResult, IssueWriteRequest } from "../../api/types";
import { claudeFailureReason } from "../../lib/claudeFailure";
import {
  NOTE_NO_HANDOVER,
  SAVED_NEXT,
  SAVED_TITLES,
  choicesFor,
  chooseReason,
  dialogTitle,
  handoverPoint,
  saveLabel,
  saveTip,
  separateRunLine,
  wholeSessionLine,
  type FlagChoice,
  type FlagSource,
} from "../../lib/flagDialog";
import { issueNumber, showFollowUpsSearch } from "../../lib/followUps";
import { NOTE_KIND_LABELS } from "../../lib/notes";
import { groupByProject } from "../../lib/repoTargets";
import { clock, clockWithDay } from "../../lib/timeline";
import { ConfirmDialog, type ConfirmDialogProps } from "../ConfirmDialog";
import { HintTip } from "../HintTip";
import { ClaudeEstimateText, ESTIMATE_FAILED_TEXT, claudeModelName } from "./ClaudeRunDialog";
import styles from "./FlagDialog.module.css";

const EXCERPT_SHOWN = 400;
const CANCEL_TIP = "Closes this without changing anything.";
const ESTIMATE_AGAIN_TIP = "Shows the token estimate again. Nothing runs until you confirm.";
const VIEW_TIP = "Opens the list, where this item is Waiting.";
const RESTARTED = "The Ledger was restarted while Claude was writing.";
const NOTHING_TO_HAND_OVER = "There is nothing in this session to write a handover from.";

/** Where the dialog is. One value, so two steps can never show together. */
type Step =
  | { name: "choose"; error: string | null }
  | { name: "estimate" }
  | { name: "running"; startedAt: number }
  | {
      name: "saved";
      kind: FlagChoice;
      followUpId: number | null;
      title: string | null;
      github: GithubResult | null;
      /** The handover was written, but its follow-up could not be made. */
      followUpLost?: boolean;
    }
  | { name: "failed"; reason: string };

function notSaved(error: unknown): string {
  if (error instanceof NetworkError) {
    return "The Ledger could not be reached. Check that it is running, then press Try again. Your note is kept.";
  }
  const reason = error instanceof Error && error.message ? error.message : "Something went wrong.";
  return `${/[.!?]$/.test(reason) ? reason : `${reason}.`} Your note is kept.`;
}

/** A 409 says why the server refuses (the status changed, the point is flagged); anything else did not reach Claude. */
function estimateError(error: unknown): string {
  return error instanceof ApiError && error.status === 409 ? error.message : ESTIMATE_FAILED_TEXT;
}

function Tick() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export interface FlagDialogProps {
  /** Read once, when the dialog opens: a change of the page's selection cannot move the flag (design D1). */
  source: FlagSource;
  /** The caller removes the dialog; focus goes back to the button that opened it. */
  onClose: () => void;
}

/** The one dialog of Flag, for a session, a message, a checkpoint row or a note. Nothing is saved or run before
 *  its primary button, and a handover runs Claude only after its estimate is confirmed. */
export function FlagDialog(props: FlagDialogProps) {
  const [source] = useState(props.source);
  const { onClose } = props;
  const id = useId();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const options = choicesFor(source);
  const sessionId = source.sessionId ?? "";
  const origin = useSessionOrigin(sessionId);
  const session =
    source.type === "note"
      ? source.sessionId
        ? {
            title: source.sessionTitle || source.sessionId,
            project: origin?.project,
            branch: origin?.branch,
            status_label: origin?.status_label,
          }
        : null
      : source.session;

  const [step, setStep] = useState<Step>({ name: "choose", error: null });
  const [choice, setChoice] = useState<FlagChoice | null>(null);
  const [note, setNote] = useState("");
  const [wantsIssue, setWantsIssue] = useState(false);
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  const [typedBody, setTypedBody] = useState<string | null>(null);
  const [draftedNote, setDraftedNote] = useState<string | null>(null);
  const [repoPath, setRepoPath] = useState<string | null>(null);
  const [sentIssue, setSentIssue] = useState<{ request: IssueWriteRequest; repo: string } | null>(null);

  const draft = useDraftIssue();
  const targets = useRepoTargets(wantsIssue);
  const flagSession = useFlagSession();
  const flagMessage = useFlagMessage();
  const flagCheckpoint = useFlagCheckpoint();
  const flagNote = useFlagNote();
  const writeIssue = useWriteIssue();
  const estimate = useClaudeEstimate();
  const start = useStartClaudeRun();
  const refreshAfterRun = useRefreshAfterClaudeRun();

  const running = step.name === "running" ? step.startedAt : null;
  const followed = useHandoverRun(sessionId, running).data;

  useEffect(() => {
    if (running === null || !followed || followed.run?.state === "running") return;
    refreshAfterRun(sessionId);
    finishRun(followed.run);
  }, [running, followed, sessionId, refreshAfterRun]);

  function finishRun(ended: ClaudeRun | null) {
    if (ended === null || ended.state === "failed") {
      setStep({ name: "failed", reason: ended === null ? RESTARTED : `${claudeFailureReason(ended.error)} Nothing was saved.` });
      return;
    }
    const made = ended.result?.follow_up;
    const followUp = made && "id" in made ? made : null;
    setStep({ name: "saved", kind: "handover", followUpId: followUp?.id ?? null, title: null, github: null, followUpLost: !followUp });
  }

  const offersIssue = source.type !== "note" && choice === "fix-later";
  const withIssue = offersIssue && wantsIssue;
  const projects = groupByProject(targets.data?.targets ?? []);
  const project =
    projects.find((p) => p.path === repoPath) ?? projects.find((p) => p.label === session?.project) ?? projects[0];
  const repo = project ? (project.main ?? project.worktrees[0]) : undefined;
  const title = typedTitle ?? draft.data?.title ?? "";
  const body = typedBody ?? draft.data?.issue_body ?? "";

  const point = handoverPoint(source);
  const extras = { note: note.trim() || undefined, point };

  /** A draft per note: the title and body the user has typed over are never replaced. */
  function requestDraft() {
    if (source.type === "note" || draftedNote === note.trim()) return;
    setDraftedNote(note.trim());
    draft.mutate({ note: note.trim(), session_id: source.sessionId, ...point });
  }

  function openEstimate() {
    setStep({ name: "estimate" });
    start.reset();
    estimate.mutate({ sessionId, action: "handover", ...extras });
  }

  function confirmRun() {
    start.mutate({ sessionId, action: "handover", ...extras }, { onSuccess: () => setStep({ name: "running", startedAt: Date.now() }) });
  }

  async function save(kind: FlagKind) {
    setStep({ name: "choose", error: null });
    const issue = withIssue && repo ? { target_id: repo.id, title: title.trim(), body } : undefined;
    setSentIssue(issue && project ? { request: issue, repo: project.label } : null);
    const typed = note.trim();
    const asked = issue ? { github_issue: issue } : {};
    try {
      let made: { follow_up: { id: number; title: string }; github?: GithubResult | null };
      if (source.type === "session") {
        made = await flagSession.mutateAsync({ session_id: source.sessionId, kind, note: typed, ...asked });
      } else if (source.type === "message") {
        made = await flagMessage.mutateAsync({ sessionId: source.sessionId, index: source.index, kind, note: typed, ...asked });
      } else if (source.type === "checkpoint") {
        const row = source.checkpointId === null ? { started: true } : { checkpoint_id: source.checkpointId };
        made = await flagCheckpoint.mutateAsync({ sessionId: source.sessionId, ...row, kind, note: typed, ...asked });
      } else {
        made = await flagNote.mutateAsync({ noteId: source.noteId, kind, note: typed });
      }
      setStep({ name: "saved", kind, followUpId: made.follow_up.id, title: made.follow_up.title, github: made.github ?? null });
    } catch (error) {
      setStep({ name: "choose", error: notSaved(error) });
    }
  }

  function retryIssue() {
    if (step.name !== "saved" || step.followUpId === null || !sentIssue) return;
    const saved = step;
    writeIssue.mutate(
      { id: step.followUpId, ...sentIssue.request },
      {
        onSuccess: (answer) => setStep({ ...saved, github: { url: answer.follow_up.issue_url } }),
        onError: (error) => setStep({ ...saved, github: { error: error.message } }),
      },
    );
  }

  /** Leaves for the Follow-ups list, where the new item is Waiting and takes the focus. */
  function view(followUpId: number | null) {
    const next = showFollowUpsSearch(params);
    for (const key of ["status", "checkpoint", "checkpoint_session", "handover", "note"]) next.delete(key);
    onClose();
    navigate({ search: next.toString() }, { state: { focusFollowUp: followUpId } });
  }

  const sessionLine = session && (
    <div className={styles.quote}>
      <b>{session.title}</b>
      <br />
      <span className={styles.muted}>{[session.project, session.branch, session.status_label].filter(Boolean).join(" · ")}</span>
    </div>
  );

  function flaggedQuote() {
    if (source.type === "session") return null;
    const text = source.text.length > EXCERPT_SHOWN ? `${source.text.slice(0, EXCERPT_SHOWN)}…` : source.text;
    const words =
      source.type === "message"
        ? [source.role, source.time && clock(source.time)]
        : source.type === "checkpoint"
          ? [source.label, source.time && clock(source.time)]
          : ["Note by you", NOTE_KIND_LABELS[source.noteKind], clockWithDay(new Date(source.createdAt), new Date())];
    return (
      <blockquote className={styles.quote}>
        <span className={styles.quoted}>{text}</span>
        <br />
        <span className={styles.muted}>{words.filter(Boolean).join(" · ")}</span>
      </blockquote>
    );
  }

  function chooseForm(error: string | null) {
    const whole = wholeSessionLine(source);
    return (
      <div className={styles.form}>
        {sessionLine}
        {flaggedQuote()}
        {error && (
          <p className={styles.alert} role="alert">
            <b>Not saved.</b> {error}
          </p>
        )}
        <fieldset className={styles.choices} disabled={saving}>
          <legend>Flag as</legend>
          {options.map((option) => (
            <label
              key={option.choice}
              className={[styles.opt, choice === option.choice && styles.on, option.off && styles.off].filter(Boolean).join(" ")}
            >
              <input
                type="radio"
                name={`${id}-choice`}
                checked={choice === option.choice}
                disabled={option.off !== undefined}
                onChange={() => setChoice(option.choice)}
              />
              <span>
                <b>{option.label}</b>
                <small>{option.off ?? option.hint}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {choice === "handover" && whole && (
          <p className={styles.alert}>
            <b>Hands over the whole session</b>
            {whole}
          </p>
        )}
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-note`}>
            Note (optional)
          </label>
          <textarea
            id={`${id}-note`}
            className="field"
            rows={2}
            value={note}
            disabled={saving}
            onChange={(event) => setNote(event.target.value)}
            onBlur={() => {
              if (withIssue) requestDraft();
            }}
          />
        </div>
        {offersIssue && (
          <label className={wantsIssue ? `${styles.opt} ${styles.on}` : styles.opt}>
            <input
              type="checkbox"
              checked={wantsIssue}
              disabled={saving}
              onChange={(event) => {
                setWantsIssue(event.target.checked);
                if (event.target.checked) requestDraft();
              }}
            />
            <span>
              <b>Also create a GitHub issue (optional)</b>
              <small>
                {wantsIssue ? "Nothing is created until you press the button below." : "You choose the repo and check the draft before it is created."}
              </small>
            </span>
          </label>
        )}
        {withIssue && (
          <>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${id}-repo`}>
                Repo
              </label>
              <select id={`${id}-repo`} className="field" value={project?.path ?? ""} onChange={(event) => setRepoPath(event.target.value)}>
                {projects.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.label}
                  </option>
                ))}
              </select>
              <span className={styles.hint}>Anyone who can see the repo can see the issue.</span>
            </div>
            {draft.isError && (
              <p className={styles.hint} role="status">
                The draft could not be made. Write the title and body yourself.
              </p>
            )}
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${id}-title`}>
                Title
              </label>
              <input id={`${id}-title`} className="field" type="text" value={title} onChange={(event) => setTypedTitle(event.target.value)} />
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${id}-body`}>
                Body
              </label>
              <textarea id={`${id}-body`} className="field" rows={4} value={body} onChange={(event) => setTypedBody(event.target.value)} />
            </div>
          </>
        )}
        {choice === "handover" && <p className={styles.hint}>{separateRunLine(source)}</p>}
        {source.type === "note" && <p className={styles.hint}>{NOTE_NO_HANDOVER}</p>}
      </div>
    );
  }

  const saving = flagSession.isPending || flagMessage.isPending || flagCheckpoint.isPending || flagNote.isPending;

  function issueReason(): string | null {
    if (!withIssue) return null;
    if (targets.isPending) return "Loading the repos…";
    if (!repo) return "No repos are available. Add a project first.";
    if (draft.isPending) return "Making the draft…";
    return title.trim() ? null : "A title is needed.";
  }

  function content(): Omit<ConfirmDialogProps, "open" | "onCancel"> {
    if (step.name === "choose") {
      const reason = choice ? issueReason() : chooseReason(options);
      return {
        title: dialogTitle(source),
        children: chooseForm(step.error),
        confirmLabel: step.error ? "Try again" : saveLabel(choice, options, withIssue),
        confirmDisabled: reason !== null,
        cancelTip: CANCEL_TIP,
        confirmTip: reason !== null ? undefined : step.error ? "Saves again with the same choice and note." : saveTip(source, choice, withIssue),
        actionsNote: reason,
        pending: saving,
        onConfirm: () => {
          if (choice === "handover") openEstimate();
          else if (choice) void save(choice);
        },
      };
    }
    if (step.name === "estimate") {
      const nothing = estimate.data?.nothing_new === true;
      return {
        title: "Write a handover note?",
        children: nothing ? (
          <p>{NOTHING_TO_HAND_OVER}</p>
        ) : (
          <>
            <p>
              A separate Claude run reads <b>{session?.title}</b> and writes the note.
            </p>
            <ClaudeEstimateText
              phase={estimate.isError ? "failed" : estimate.isSuccess ? "confirm" : "estimating"}
              modelName={claudeModelName(estimate.data?.model, "Claude Sonnet")}
              inputTokens={estimate.data?.input_tokens}
              replyCapTokens={estimate.data?.reply_cap_tokens}
              inputKind="of transcript"
            />
          </>
        ),
        confirmLabel: nothing ? null : "Write handover",
        confirmDisabled: !estimate.isSuccess && !estimate.isError,
        error: estimate.isError ? estimateError(estimate.error) : start.isError ? start.error.message : null,
        pending: start.isPending,
        onConfirm: estimate.isError ? openEstimate : confirmRun,
        cancelTip: CANCEL_TIP,
        confirmTip: estimate.isError ? ESTIMATE_AGAIN_TIP : "Starts the Claude run now. When it ends, the follow-up appears as Waiting.",
      };
    }
    if (step.name === "running") {
      return {
        title: "Writing the handover note…",
        children: (
          <p role="status">
            Claude is reading {session?.title}. You can leave this page. The follow-up appears when it finishes. If it fails
            after you leave, the session’s Timeline card says so, with Retry.
          </p>
        ),
        cancelLabel: "Close",
        cancelTip: "Closes this. The run carries on and the follow-up appears when it finishes.",
        confirmLabel: null,
        onConfirm: () => {},
      };
    }
    if (step.name === "failed") {
      return {
        title: "Not written.",
        children: (
          <p className={styles.alert} role="alert">
            <b>The handover note was not written:</b> {step.reason}
          </p>
        ),
        confirmLabel: "Try again",
        cancelTip: CANCEL_TIP,
        confirmTip: ESTIMATE_AGAIN_TIP,
        onConfirm: openEstimate,
      };
    }
    const issueError = step.github && "error" in step.github ? step.github.error : null;
    const issueUrl = step.github && "url" in step.github ? step.github.url : null;
    const number = issueUrl ? issueNumber(issueUrl) : null;
    const toList = step.followUpId;
    return {
      title: (
        <>
          <Tick /> {SAVED_TITLES[step.kind]}
        </>
      ),
      children: (
        <div className={styles.form}>
          {step.followUpLost ? (
            <p className={styles.alert} role="alert">
              Handover written. The follow-up could not be created. The handover still stands.
            </p>
          ) : (
            <>
              {step.kind === "fix-later" && (
                <p>
                  {step.github && step.title ? `“${step.title}” is Waiting.` : "The follow-up is Waiting."}
                  {issueUrl && ` GitHub issue${number ? ` #${number}` : ""} was created in ${sentIssue?.repo}.`}
                </p>
              )}
              {issueError !== null ? (
                <p className={styles.alert} role="alert">
                  <b>Saved to Follow-ups. GitHub issue not created:</b> {issueError}
                </p>
              ) : (
                <p className={styles.next} role="status">
                  {SAVED_NEXT[step.kind]}
                </p>
              )}
            </>
          )}
        </div>
      ),
      cancelLabel: "Close",
      cancelTip: "Closes this. The follow-up stays in Follow-ups.",
      confirmTip: issueError !== null ? "Tries to create the GitHub issue again. The follow-up is already saved." : VIEW_TIP,
      extraActions: issueError !== null && (
        <HintTip text={VIEW_TIP}>
          {(tipId) => (
            <button type="button" className="button" disabled={writeIssue.isPending} aria-describedby={tipId} onClick={() => view(toList)}>
              View in Follow-ups
            </button>
          )}
        </HintTip>
      ),
      confirmLabel: issueError !== null ? "Try again" : "View in Follow-ups",
      pending: writeIssue.isPending,
      onConfirm: issueError !== null ? retryIssue : () => view(toList),
    };
  }

  return <ConfirmDialog {...content()} open confirmTone="primary" className={styles.dialog} onCancel={onClose} />;
}
