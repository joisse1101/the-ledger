import { useEffect, useRef, useState } from "react";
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
  useIssueRepo,
  useReadIssueLinks,
  useRefreshAfterClaudeRun,
  useRepoTargets,
  useSessionOrigin,
  useStartClaudeRun,
  useWriteIssue,
} from "../../api/queries";
import type { ClaudeRun, FlagKind, GithubResult, HandoverPoint, IssueWriteRequest, ReadIssue } from "../../api/types";
import { claudeFailureReason } from "../../lib/claudeFailure";
import {
  SAVED_TITLES,
  choicesFor,
  chooseReason,
  dialogTitle,
  handoverPoint,
  saveLabel,
  saveTip,
  type FlagChoice,
  type FlagSource,
} from "../../lib/flagDialog";
import { showFollowUpsSearch } from "../../lib/followUps";
import { LINKS_LABEL, LINKS_UNREACHABLE, addedText, linkHint, removedText } from "../../lib/linkedIssues";
import { groupByProject } from "../../lib/repoTargets";
import { ConfirmDialog, type ConfirmDialogProps } from "../ConfirmDialog";
import { HintTip } from "../HintTip";
import { ClaudeEstimateText, ESTIMATE_FAILED_TEXT, claudeModelName } from "./ClaudeRunDialog";
import { TickIcon } from "./dialogIcons";
import { FlagForm } from "./FlagForm";
import { FlagIssueFields } from "./FlagIssueFields";
import { FailedStep, RunningStep, SavedStep } from "./FlagResult";
import { LinkIssuesField } from "./LinkIssuesField";
import styles from "./FlagDialog.module.css";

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
      /** How many existing issues were linked. */
      linked: number;
      /** What a save that worked on Try again names: the note, else the follow-up's title. */
      retried?: string;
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

/** The existing issues of the flag, and the text not yet added. */
interface Links {
  issues: ReadIssue[];
  draft: string;
  reason: string;
  said: string;
}

const NO_LINKS: Links = { issues: [], draft: "", reason: "", said: "" };

/** A 409 says why the server refuses (the status changed, the point is flagged); anything else did not reach Claude. */
function estimateError(error: unknown): string {
  return error instanceof ApiError && error.status === 409 ? error.message : ESTIMATE_FAILED_TEXT;
}

export interface FlagDialogProps {
  /** Read once, when the dialog opens: a change of the page's selection cannot move the flag (design D1). */
  source: FlagSource;
  /** The caller removes the dialog; focus goes back to the button that opened it. */
  onClose: () => void;
  /** Chosen as the dialog opens, for Hand over… and a retry; ignored when the source does not offer it. */
  initialChoice?: FlagChoice;
  initialNote?: string;
  /** Where a handover says the work stopped, when `source` is the whole session (a retry that no longer has
   *  the message or checkpoint itself). */
  initialPoint?: HandoverPoint | null;
}

/** The one dialog of Flag, for a session, a message, a checkpoint row or a note. Nothing is saved or run before
 *  its primary button, and a handover runs Claude only after its estimate is confirmed. */
export function FlagDialog(props: FlagDialogProps) {
  const [source] = useState(props.source);
  const { onClose } = props;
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
  // Each failed save is its own step, so that the focus goes to the message every time.
  const failures = useRef(0);
  const [choice, setChoice] = useState<FlagChoice | null>(() =>
    options.some((option) => option.choice === props.initialChoice && !option.off) ? props.initialChoice! : null,
  );
  const [note, setNote] = useState(props.initialNote ?? "");
  const [sentPoint] = useState(props.initialPoint ?? undefined);
  const [wantsIssue, setWantsIssue] = useState(false);
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  const [typedBody, setTypedBody] = useState<string | null>(null);
  const [draftedNote, setDraftedNote] = useState<string | null>(null);
  const [repoPath, setRepoPath] = useState<string | null>(null);
  const [sentIssue, setSentIssue] = useState<{ request: IssueWriteRequest; repo: string } | null>(null);
  const [links, setLinks] = useState(NO_LINKS);
  const [repoMissing, setRepoMissing] = useState(false);
  const [saveRunning, setSaveRunning] = useState(false);
  const saveStarted = useRef(false);
  const linkField = useRef<HTMLInputElement>(null);
  const repoChoice = useRef<HTMLSelectElement>(null);

  const draft = useDraftIssue();
  const targets = useRepoTargets(wantsIssue);
  const flagSession = useFlagSession();
  const flagMessage = useFlagMessage();
  const flagCheckpoint = useFlagCheckpoint();
  const flagNote = useFlagNote();
  const writeIssue = useWriteIssue();
  const readLinks = useReadIssueLinks();
  const linksShown = choice === "fix-later" || choice === "bookmark";
  const issueRepo = useIssueRepo(session?.project ?? "", linksShown);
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
    setStep({ name: "saved", kind: "handover", followUpId: followUp?.id ?? null, title: null, github: null, linked: 0, followUpLost: !followUp });
  }

  const offersIssue = source.type !== "note" && choice === "fix-later";
  const withIssue = offersIssue && wantsIssue;
  const projects = groupByProject(targets.data?.targets ?? []);
  // A new issue goes to GitHub, so a project known to have no GitHub repo is not chosen for the user, and no other
  // project stands in for it.
  const hasNoGithubRepo = issueRepo.data !== undefined && issueRepo.data.repo?.provider !== "github";
  const ownProject = hasNoGithubRepo ? undefined : projects.find((p) => p.label === session?.project);
  const project = repoPath === null ? ownProject : projects.find((p) => p.path === repoPath);
  const repo = project ? (project.main ?? project.worktrees[0]) : undefined;
  const title = typedTitle ?? draft.data?.title ?? "";
  const body = typedBody ?? draft.data?.issue_body ?? "";

  const point = handoverPoint(source) ?? sentPoint;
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

  /** Adds the text left in the field. Null when any of it was refused, else every issue of the flag. */
  async function addDraft(): Promise<ReadIssue[] | null> {
    const text = links.draft;
    if (!text.trim()) return links.issues;
    try {
      const read = await readLinks.mutateAsync({ text, project: session?.project ?? "", linked: links.issues.map((issue) => issue.url) });
      setLinks((now) => {
        const issues = [...now.issues, ...read.issues];
        return { issues, draft: read.left.join(" "), reason: read.error ?? "", said: addedText(read.issues, issues.length) };
      });
      return read.left.length ? null : [...links.issues, ...read.issues];
    } catch (error) {
      const reason = error instanceof NetworkError ? LINKS_UNREACHABLE : (error as Error).message;
      setLinks((now) => ({ ...now, reason, said: "" }));
      return null;
    }
  }

  function removeLink(index: number) {
    setLinks((now) => ({
      ...now,
      issues: now.issues.filter((_, at) => at !== index),
      reason: "",
      said: removedText(now.issues[index]),
    }));
  }

  /** Saves once, however often the button is pressed while the text in the field is still being read. */
  async function save(kind: FlagKind) {
    if (saveStarted.current) return;
    saveStarted.current = true;
    setSaveRunning(true);
    try {
      await saveFlag(kind);
    } finally {
      saveStarted.current = false;
      setSaveRunning(false);
    }
  }

  async function saveFlag(kind: FlagKind) {
    const missingRepo = withIssue && !repo;
    setRepoMissing(missingRepo);
    const linked = await addDraft();
    if (linked === null) {
      linkField.current?.focus();
      return;
    }
    if (missingRepo) {
      repoChoice.current?.focus();
      return;
    }
    const again = step.name === "choose" && step.error !== null;
    setStep({ name: "choose", error: null });
    const issue = withIssue && repo ? { target_id: repo.id, title: title.trim(), body } : undefined;
    setSentIssue(issue && project ? { request: issue, repo: project.label } : null);
    const typed = note.trim();
    const linking = linked.length ? { issue_links: linked.map((one) => one.url) } : {};
    const asked = { ...(issue ? { github_issue: issue } : {}), ...linking };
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
        made = await flagNote.mutateAsync({ noteId: source.noteId, kind, note: typed, ...linking });
      }
      const { id: followUpId, title: madeTitle } = made.follow_up;
      const retried = again ? typed || madeTitle : undefined;
      setStep({ name: "saved", kind, followUpId, title: madeTitle, github: made.github ?? null, linked: linked.length, retried });
    } catch (error) {
      failures.current += 1;
      setStep({ name: "choose", error: notSaved(error) });
    }
  }

  function retryIssue() {
    if (step.name !== "saved" || step.followUpId === null || !sentIssue) return;
    const saved = step;
    writeIssue.mutate(
      { id: step.followUpId, ...sentIssue.request },
      {
        onSuccess: (answer) => setStep({ ...saved, github: { url: answer.url } }),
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

  function chooseForm(error: string | null) {
    return (
      <FlagForm
        source={source}
        point={source.type === "session" ? sentPoint : undefined}
        session={session}
        error={error}
        saving={saving}
        options={options}
        choice={choice}
        onChoice={setChoice}
        note={note}
        onNote={setNote}
        onNoteBlur={() => {
          if (withIssue) requestDraft();
        }}
      >
        {linksShown && (
          <LinkIssuesField
            label={LINKS_LABEL}
            hint={linkHint(issueRepo.data?.repo?.label)}
            issues={links.issues}
            draft={links.draft}
            reason={links.reason}
            said={links.said}
            busy={saving || readLinks.isPending}
            inputRef={linkField}
            onDraft={(draft) => setLinks((now) => ({ ...now, draft, reason: "" }))}
            onAdd={() => void addDraft()}
            onRemove={removeLink}
          />
        )}
        {offersIssue && (
          <FlagIssueFields
            wanted={wantsIssue}
            onWanted={(wanted) => {
              setWantsIssue(wanted);
              setRepoMissing(false);
              if (wanted) requestDraft();
            }}
            saving={saving}
            projects={projects}
            repoPath={project?.path ?? ""}
            onRepo={(path) => {
              setRepoPath(path);
              setRepoMissing(false);
            }}
            ownRepo={ownProject !== undefined}
            repoMissing={repoMissing}
            repoRef={repoChoice}
            draftFailed={draft.isError}
            title={title}
            onTitle={setTypedTitle}
            body={body}
            onBody={setTypedBody}
          />
        )}
      </FlagForm>
    );
  }

  const saving = saveRunning || flagSession.isPending || flagMessage.isPending || flagCheckpoint.isPending || flagNote.isPending;

  function issueReason(): string | null {
    if (!withIssue) return null;
    if (targets.isPending) return "Loading the repos…";
    if (!projects.length) return "No repos are available. Add a project first.";
    if (draft.isPending) return "Making the draft…";
    return title.trim() ? null : "A title is needed.";
  }

  function content(): Omit<ConfirmDialogProps, "open" | "onCancel"> {
    if (step.name === "choose") {
      const reason = choice ? issueReason() : chooseReason(options);
      return {
        title: dialogTitle(source),
        children: chooseForm(step.error),
        step: step.error ? `not-saved-${failures.current}` : undefined,
        confirmLabel: step.error ? "Try again" : saveLabel(choice, options, withIssue),
        confirmDisabled: reason !== null || readLinks.isPending,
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
        step: estimate.isError || start.isError ? `estimate-error-${estimate.submittedAt}-${start.submittedAt}` : "estimate",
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
        children: <RunningStep sessionTitle={session?.title} />,
        step: "running",
        cancelLabel: "Close",
        cancelTip: "Closes this. The run carries on and the follow-up appears when it finishes.",
        confirmLabel: null,
        onConfirm: () => {},
      };
    }
    if (step.name === "failed") {
      return {
        title: "Not written",
        children: <FailedStep reason={step.reason} />,
        step: "failed",
        confirmLabel: "Try again",
        cancelTip: CANCEL_TIP,
        confirmTip: ESTIMATE_AGAIN_TIP,
        onConfirm: openEstimate,
      };
    }
    const issueError = step.github && "error" in step.github ? step.github.error : null;
    const toList = step.followUpId;
    return {
      title: (
        <>
          <TickIcon /> {SAVED_TITLES[step.kind]}
        </>
      ),
      children: (
        <SavedStep
          kind={step.kind}
          github={step.github}
          linked={step.linked}
          name={step.retried ?? (step.github ? step.title : null)}
          repo={sentIssue?.repo}
          followUpLost={step.followUpLost}
        />
      ),
      step: `saved-${writeIssue.submittedAt}`,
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

  return <ConfirmDialog {...content()} open confirmTone="primary" drawn className={styles.dialog} onCancel={onClose} />;
}
