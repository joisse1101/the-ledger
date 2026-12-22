import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  useDraftIssue,
  useFlagIssue,
  useFlagMessage,
  useRepoTargets,
  useWriteIssue,
  type SessionOrigin,
} from "../../api/queries";
import type { FlaggedIssue, IssueKind, SessionMessage, TimelineCard } from "../../api/types";
import { ISSUE_TAG_LABELS, foundSession, issueNumber } from "../../lib/issues";
import { groupByProject } from "../../lib/repoTargets";
import { clock } from "../../lib/timeline";
import { ButtonSelector } from "../ButtonSelector";
import { StatusBadge } from "./StatusBadge";
import styles from "./FlagIssueDialog.module.css";

export type FlagStep = "prompt" | "issue" | "bookmark";

interface Done {
  heading: string;
  detail: string;
}

const STEP_COPY: Record<FlagStep, { title: string; hint: string; primary: string }> = {
  prompt: { title: "Copy a prompt", hint: "Make a prompt to paste into a new session of your own.", primary: "Copy prompt" },
  issue: { title: "Write an issue", hint: "Draft a tracker issue in any repo.", primary: "Create issue" },
  bookmark: { title: "Just bookmark", hint: "Keep the flag under Issues. Decide later.", primary: "Save bookmark" },
};
/** The hints of the Next step choices when the flag is on one message (FlagIssue board, state 6). */
const MESSAGE_STEP_HINTS: Record<FlagStep, string> = {
  prompt: "Make a prompt for a fresh session and copy it.",
  issue: "Draft a tracker issue in any repo.",
  bookmark: "Only the flag is kept. It is not an issue.",
};
const ROLE_LABELS = { user: "Your prompt", assistant: "Assistant reply" } as const;
const EXCERPT_SHOWN = 400;
const CREATE_FAILED = "Couldn't create the issue. The message is not flagged and nothing was saved. Your note and the title are still here. Try again.";
const TAG_OPTIONS = (Object.keys(ISSUE_TAG_LABELS) as IssueKind[]).map((value) => ({ value, label: ISSUE_TAG_LABELS[value] }));
const PIN_ICON = "M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10zM12 8.5v5";
const DOC_ICON = "M7 3h8l4 4v14H7zM14 3v5h5";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function Icon({ path }: { path: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** The message a flag is raised from, in the session card's Messages section. */
export interface FlagMessageTarget {
  sessionId: string;
  sessionTitle: string;
  message: SessionMessage;
  /** Where the session ran and its status, when a loaded list knows them. */
  origin?: SessionOrigin;
}

export interface FlagIssueDialogProps {
  /** The Timeline card a new flag is raised from. */
  card?: TimelineCard;
  /** Message mode: the flag is raised from one message. Saves only through the message-flag route. */
  message?: FlagMessageTarget;
  /** Shows "Tag to an existing issue instead" in message mode; left out, the link is hidden. */
  onTagInstead?: (note: string) => void;
  /** An existing issue to act on, from the Issues view. */
  issue?: FlaggedIssue;
  /** The step chosen when it opens (the Issues view's buttons). */
  initialStep?: FlagStep;
  onClose: () => void;
  onShowIssues: () => void;
}

/** The Flag an issue dialog: a tag and a note, then one next step (copy a prompt, write an issue
 *  or just bookmark). Nothing is saved or run before the primary button; Cancel keeps no flag. With
 *  `issue` it acts on a flag that already exists and skips the tag and note. */
export function FlagIssueDialog({ card, message, onTagInstead, issue, initialStep, onClose, onShowIssues }: FlagIssueDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [tag, setTag] = useState<IssueKind>(issue?.kind ?? "issue");
  const [note, setNote] = useState(issue ? issue.description || issue.title : "");
  const [step, setStep] = useState<FlagStep | null>(initialStep ?? null);
  const [editing, setEditing] = useState(false);
  const [draftedNote, setDraftedNote] = useState<string | null>(null);
  const [title, setTitle] = useState(issue?.title ?? "");
  const [prompt, setPrompt] = useState("");
  const [body, setBody] = useState("");
  const [repoPath, setRepoPath] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<number | null>(issue?.id ?? null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [messageFlagged, setMessageFlagged] = useState(false);
  const [createdIssueUrl, setCreatedIssueUrl] = useState("");
  const isMessage = message !== undefined;

  const draft = useDraftIssue();
  const flagMessage = useFlagMessage();
  const flag = useFlagIssue();
  const writeIssue = useWriteIssue();
  const targets = useRepoTargets(true);
  const busy = flag.isPending || writeIssue.isPending || flagMessage.isPending;

  const found = issue ? foundSession(issue) : undefined;
  const sessionId = message?.sessionId ?? card?.session_id ?? found?.session_id;
  const sessionTitle = message?.sessionTitle ?? card?.title ?? found?.title ?? "";
  const projects = useMemo(() => groupByProject(targets.data?.targets ?? []), [targets.data]);
  const wantedProject = card?.project ?? found?.project;
  const project = projects.find((p) => p.path === repoPath) ?? projects.find((p) => p.label === wantedProject) ?? projects[0];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function requestDraft(forStep: FlagStep, forNote: string) {
    // A bookmark needs no draft.
    if (isMessage && forStep === "bookmark") return;
    if (!forNote.trim() || draftedNote === forNote) return;
    draft.mutate(
      { note: forNote, session_id: sessionId, message_index: message?.message.index },
      {
        onSuccess: (made) => {
          setDraftedNote(forNote);
          setTitle(made.title);
          setPrompt(made.prompt);
          setBody(made.issue_body);
        },
      },
    );
    setStep(forStep);
  }

  function chooseStep(next: FlagStep) {
    setStep(next);
    setError(null);
    requestDraft(next, note);
  }

  useEffect(() => {
    if (initialStep) requestDraft(initialStep, note);
    // Only the first draft, for the step the Issues view opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function finishEditing() {
    setEditing(false);
    if (step) requestDraft(step, note);
  }

  /** Message mode saves only here, through the message-flag route; the issue ending creates the repo
   *  issue first on the server, so a failure leaves nothing saved. */
  async function submitMessage() {
    if (!step || !message) return;
    setError(null);
    try {
      let createdUrl = createdIssueUrl;
      if (!messageFlagged) {
        const target = project ? (project.main ?? project.worktrees[0]) : undefined;
        const issueFields = step === "issue" && target ? { target_id: target.id, title: title.trim(), body } : {};
        const made = await flagMessage.mutateAsync({
          sessionId: message.sessionId,
          index: message.message.index,
          ending: step,
          note: note.trim(),
          ...issueFields,
        });
        createdUrl = made.issue?.issue_url ?? "";
        setCreatedIssueUrl(createdUrl);
        setMessageFlagged(true);
      }
      const label = project?.label ?? "the repo";
      if (step === "prompt") {
        await navigator.clipboard.writeText(prompt.trim());
        setDone({
          heading: "Prompt copied",
          detail: `Paste it into a new Claude Code session in ${label}. No issue was made: the flag is kept on its own, with no issue.`,
        });
      } else if (step === "bookmark") {
        setDone({ heading: "Bookmark saved", detail: "The message now shows a filled flag." });
      } else {
        const number = issueNumber(createdUrl);
        setDone({
          heading: `Issue ${number ? `#${number} ` : ""}created in ${label}`,
          detail: "It now shows under Issues, with this message as its first evidence.",
        });
      }
    } catch (failure) {
      if (messageFlagged) setError(`${messageOf(failure)} The message is flagged.`);
      else if (step === "issue" && !/already flagged/i.test(messageOf(failure))) setError(CREATE_FAILED);
      else setError(`${messageOf(failure)} Nothing was saved.`);
    }
  }

  async function submit() {
    if (isMessage) return submitMessage();
    if (!step) return;
    setError(null);
    let flagSaved = savedId !== null;
    try {
      let id = savedId;
      if (id === null) {
        const made = await flag.mutateAsync({
          // A bookmark or a prompt keeps only a flag on the card; the server leaves such a flag out of Issues.
          kind: step === "issue" ? tag : "bookmark",
          title: title.trim(),
          description: note.trim(),
          repo: project?.label ?? "",
          session_id: sessionId,
        });
        id = made.id;
        setSavedId(id);
        flagSaved = true;
      }
      if (step === "bookmark") {
        setDone(
          issue
            ? { heading: "Bookmark saved", detail: "It now shows under Issues." }
            : { heading: "Bookmark saved", detail: "The card now shows a filled flag. It is not an issue, so it does not appear under Issues." },
        );
      } else if (step === "prompt") {
        await navigator.clipboard.writeText(prompt.trim());
        setDone(
          issue
            ? { heading: "Prompt copied", detail: "Paste it into a new Claude Code session. The flag shows under Issues." }
            : {
                heading: "Prompt copied",
                detail: `Paste it into a new Claude Code session in ${project?.label ?? "the repo"}. No issue was made: the flag is kept on its own, with no issue.`,
              },
        );
      } else {
        if (!project) throw new Error("Choose a repo first.");
        const target = project.main ?? project.worktrees[0];
        const written = await writeIssue.mutateAsync({ id, target_id: target.id, title: title.trim(), body });
        const number = issueNumber(written.issue_url);
        setDone({
          heading: `Issue ${number ? `#${number} ` : ""}created in ${project.label}`,
          detail: sessionTitle
            ? `It now shows under Issues, linked to the card of ${sessionTitle}.`
            : "It now shows under Issues.",
        });
      }
    } catch (failure) {
      setError(
        flagSaved
          ? `${messageOf(failure)} The flag is saved under Issues.`
          : `${messageOf(failure)} Nothing was saved.`,
      );
    }
  }

  // A message or card flag ended as a bookmark or a prompt makes no issue, so there is nothing to show under Issues.
  const noIssueMade = (isMessage || (!issue && card !== undefined)) && step !== "issue";
  const noteMissing = !issue && !note.trim();
  const messageReason = !step
    ? "Choose a next step first."
    : step !== "bookmark" && noteMissing
      ? "Describe what you noticed first."
      : draft.isPending
        ? "Making the draft…"
        : draft.isError && step !== "bookmark"
          ? "The draft could not be made."
          : step === "issue" && !title.trim()
            ? "A title is needed."
            : null;
  const cardReason = !step ? "Choose a next step first." : noteMissing ? "Describe what you noticed first." : draft.isPending ? "Making the draft…" : draft.isError ? "The draft could not be made." : !title.trim() ? "A title is needed." : null;
  const disabledReason = isMessage ? messageReason : cardReason;
  const showFields = !issue && (isMessage || editing || (!step && !done));
  const steps: FlagStep[] = issue ? (issue.status === "written" ? ["prompt"] : ["prompt", "issue"]) : ["prompt", "issue", "bookmark"];

  const noRepos = !targets.isPending && projects.length === 0;
  const repoSelect = noRepos ? (
    <div className={styles.field}>
      <span className={styles.label}>Repo</span>
      <span className={styles.hint} role="status">No repos are available. Add a project first.</span>
    </div>
  ) : (
    <div className={styles.field}>
      <label htmlFor={`${titleId}-repo`}>{step === "issue" ? "Repo for the issue" : "Repo"}</label>
      <select
        id={`${titleId}-repo`}
        className="field"
        value={project?.path ?? ""}
        onChange={(event) => {
          setRepoPath(event.target.value);
        }}
      >
        {projects.map((p) => (
          <option key={p.path} value={p.path}>
            {p.label}
          </option>
        ))}
      </select>
      {step === "issue" && <span className={styles.hint}>It can be a different codebase from the session&apos;s own.</span>}
      {step === "prompt" && <span className={styles.hint}>The prompt names this repo. Open the session there yourself.</span>}
    </div>
  );

  return (
    <dialog
      ref={dialogRef}
      className={styles.root}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        // Escape belongs to this dialog alone: the session card behind it stays open.
        if (event.key === "Escape") event.stopPropagation();
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className={styles.body}>
        {done ? (
          <>
            <div className={styles.done}>
              <span className={styles.ok} aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m5 12 5 5 9-10" />
                </svg>
              </span>
              <div className={styles.doneText} role="status">
                <h2 id={titleId}>{done.heading}</h2>
                <p>{done.detail}</p>
              </div>
            </div>
            <div className={styles.actions}>
              <button type="button" className="button" onClick={onClose}>
                Close
              </button>
              {!noIssueMade && (
                <button type="button" className="button button-primary" onClick={onShowIssues}>
                  Show in Issues
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <h2 id={titleId}>{issue ? "Act on this issue" : "Flag an issue"}</h2>
            {message && (
              <div className={styles.origin}>
                <div className={styles.originRow}>
                  <b>{message.sessionTitle}</b>
                  {message.origin && <StatusBadge session={message.origin} />}
                </div>
                <span className={styles.path}>
                  {[
                    message.origin?.project,
                    message.origin?.branch,
                    message.message.kind === "tool_result" ? "Tool result" : ROLE_LABELS[message.message.role],
                    clock(message.message.time),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className={styles.excerptLabel}>The message</span>
                <blockquote className={styles.excerpt}>
                  {message.message.text.length > EXCERPT_SHOWN ? `${message.message.text.slice(0, EXCERPT_SHOWN)}…` : message.message.text}
                </blockquote>
                <span className={styles.hint}>Kept with the issue as evidence: this excerpt, who said it, and when.</span>
              </div>
            )}
            {card && (
              <div className={styles.origin}>
                <div className={styles.originRow}>
                  <b>{card.title}</b>
                  <StatusBadge session={card} />
                </div>
                <span className={styles.path}>{[card.project, card.git_branch].filter(Boolean).join(" · ")}</span>
              </div>
            )}
            {showFields && (
              <>
                {!isMessage && (
                  <div className={styles.field}>
                    <span className={styles.label} id={`${titleId}-tag`}>Tag</span>
                    <ButtonSelector label="Tag" hideLabel options={TAG_OPTIONS} value={tag} onChange={setTag} />
                  </div>
                )}
                <div className={styles.field}>
                  <label htmlFor={`${titleId}-note`}>What did you notice?</label>
                  <textarea
                    id={`${titleId}-note`}
                    className="field"
                    rows={3}
                    value={note}
                    disabled={messageFlagged}
                    onChange={(event) => setNote(event.target.value)}
                    onBlur={() => {
                      if (isMessage && step) requestDraft(step, note);
                    }}
                  />
                </div>
                {message && (
                  <p className={styles.points}>
                    <Icon path={PIN_ICON} />
                    <span>
                      Points to: <b>{message.sessionTitle}, message at {clock(message.message.time)}</b>
                    </span>
                  </p>
                )}
                {card && (
                  <p className={styles.points}>
                    <Icon path={PIN_ICON} />
                    <span>
                      Points to: <b>{card.title} at {clock(new Date())}</b>
                    </span>
                  </p>
                )}
                {editing && (
                  <button type="button" className={styles.link} onClick={finishEditing}>
                    Done editing
                  </button>
                )}
              </>
            )}
            {!showFields && (
              <div className={styles.summary}>
                <span>
                  <span className={styles.tag}>{ISSUE_TAG_LABELS[issue?.kind ?? tag]}</span>
                  {title || note}
                </span>
                {!issue && (
                  <button type="button" className={styles.link} onClick={() => setEditing(true)}>
                    Edit
                  </button>
                )}
              </div>
            )}
            <fieldset className={styles.steps}>
              <legend className={styles.label}>Next step</legend>
              {steps.map((option) => (
                <label key={option} className={step === option ? `${styles.opt} ${styles.optOn}` : styles.opt}>
                  <input type="radio" name={`${titleId}-step`} checked={step === option} disabled={busy || messageFlagged || (!isMessage && noteMissing)} onChange={() => chooseStep(option)} />
                  <span className={styles.optText}>
                    <b>{STEP_COPY[option].title}</b>
                    <span>{isMessage || !issue ? MESSAGE_STEP_HINTS[option] : STEP_COPY[option].hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {message && onTagInstead && (
              <button type="button" className={styles.link} disabled={busy} onClick={() => onTagInstead(note.trim())}>
                Tag to an existing issue instead
              </button>
            )}
            {step === "prompt" && (
              <div className={styles.reveal}>
                <div className={styles.field}>
                  <label htmlFor={`${titleId}-prompt`}>Prompt for a new session</label>
                  <textarea id={`${titleId}-prompt`} className={`field ${styles.mono}`} rows={8} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
                  <span className={styles.hint}>Made from the flag and the session. You can edit it.</span>
                </div>
                {repoSelect}
              </div>
            )}
            {step === "issue" && (
              <div className={styles.reveal}>
                {repoSelect}
                <p className={styles.drafted}>
                  <Icon path={DOC_ICON} />
                  <span>
                    {isMessage
                      ? "The body is drafted by the write-issue command from your note and the message. Nothing is created until you press Create issue."
                      : "Drafted from your note and the session. Nothing is created until you press Create issue."}
                  </span>
                </p>
                <div className={styles.field}>
                  <label htmlFor={`${titleId}-title`}>Title</label>
                  <input id={`${titleId}-title`} className="field" type="text" value={title} onChange={(event) => setTitle(event.target.value)} />
                </div>
                {!isMessage && (
                  <div className={styles.field}>
                    <label htmlFor={`${titleId}-body`}>Body</label>
                    <textarea id={`${titleId}-body`} className="field" rows={8} value={body} onChange={(event) => setBody(event.target.value)} />
                  </div>
                )}
              </div>
            )}
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <button type="button" className="button" disabled={busy} onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="button button-primary"
                disabled={busy || disabledReason !== null || ((step === "prompt" || step === "issue") && !project)}
                aria-describedby={disabledReason ? `${titleId}-why` : undefined}
                onClick={() => void submit()}
              >
                {busy ? "Working…" : error ? (isMessage ? "Try again" : "Retry") : step ? STEP_COPY[step].primary : "Save flag"}
              </button>
              {disabledReason && (
                <span className={styles.why} id={`${titleId}-why`}>
                  {disabledReason}
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
