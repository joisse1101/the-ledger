import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  useDraftIssue,
  useFlagIssue,
  useStartIssueSession,
  useTerminalTargets,
  useWriteIssue,
} from "../../api/queries";
import type { FlaggedIssue, IssueKind, TimelineCard } from "../../api/types";
import { ISSUE_TAG_LABELS, NEW_WORKTREE_TYPE, foundSession, issueNumber, worktreeName, worktreeSlug } from "../../lib/issues";
import { groupByProject } from "../../lib/startTargets";
import { clock } from "../../lib/timeline";
import { ButtonSelector } from "../ButtonSelector";
import { StatusBadge } from "./StatusBadge";
import styles from "./FlagIssueDialog.module.css";

export type FlagStep = "session" | "issue" | "bookmark";
type WorktreeMode = "new" | "existing";

interface Done {
  heading: string;
  detail: string;
}

const STEP_COPY: Record<FlagStep, { title: string; hint: string; primary: string }> = {
  session: { title: "Start a new session", hint: "Make a prompt and run it in a fresh session.", primary: "Start session" },
  issue: { title: "Write an issue", hint: "Draft a tracker issue in any repo.", primary: "Create issue" },
  bookmark: { title: "Just bookmark", hint: "Keep the flag under Issues. Decide later.", primary: "Save bookmark" },
};
const TAG_OPTIONS = (Object.keys(ISSUE_TAG_LABELS) as IssueKind[]).map((value) => ({ value, label: ISSUE_TAG_LABELS[value] }));
const WORKTREE_OPTIONS: { value: WorktreeMode; label: string }[] = [
  { value: "new", label: "New worktree" },
  { value: "existing", label: "Existing branch" },
];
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

export interface FlagIssueDialogProps {
  /** The Timeline card a new flag is raised from. */
  card?: TimelineCard;
  /** An existing issue to act on, from the Issues view. */
  issue?: FlaggedIssue;
  /** The step chosen when it opens (the Issues view's buttons). */
  initialStep?: FlagStep;
  onClose: () => void;
  onShowIssues: () => void;
}

/** The Flag an issue dialog: a tag and a note, then one next step (start a new session, write an issue
 *  or just bookmark). Nothing is saved or run before the primary button; Cancel keeps no flag. With
 *  `issue` it acts on a flag that already exists and skips the tag and note. */
export function FlagIssueDialog({ card, issue, initialStep, onClose, onShowIssues }: FlagIssueDialogProps) {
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
  const [mode, setMode] = useState<WorktreeMode>("new");
  const [existingId, setExistingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<number | null>(issue?.id ?? null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const draft = useDraftIssue();
  const flag = useFlagIssue();
  const startSession = useStartIssueSession();
  const writeIssue = useWriteIssue();
  const targets = useTerminalTargets(true);
  const busy = flag.isPending || startSession.isPending || writeIssue.isPending;

  const found = issue ? foundSession(issue) : undefined;
  const sessionId = card?.session_id ?? found?.session_id;
  const sessionTitle = card?.title ?? found?.title ?? "";
  const projects = useMemo(() => groupByProject(targets.data?.targets ?? []), [targets.data]);
  const wantedProject = card?.project ?? found?.project;
  const project = projects.find((p) => p.path === repoPath) ?? projects.find((p) => p.label === wantedProject) ?? projects[0];
  const choices = project ? [...(project.main ? [project.main] : []), ...project.worktrees] : [];
  const worktreeMode: WorktreeMode = project?.main ? mode : "existing";
  const existing = choices.find((t) => t.id === existingId) ?? choices[0];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function requestDraft(forStep: FlagStep, forNote: string) {
    if (!forNote.trim() || draftedNote === forNote) return;
    draft.mutate(
      { note: forNote, session_id: sessionId },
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

  async function copyPrompt() {
    await navigator.clipboard.writeText(prompt);
    setCopied(true);
  }

  async function submit() {
    if (!step) return;
    setError(null);
    let flagSaved = savedId !== null;
    try {
      let id = savedId;
      if (id === null) {
        const made = await flag.mutateAsync({
          kind: step === "bookmark" ? "bookmark" : tag,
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
        setDone({ heading: "Bookmark saved", detail: "It now shows under Issues." });
      } else if (step === "session") {
        const target = worktreeMode === "new" ? project?.main : existing;
        if (!target) throw new Error("Choose a repo first.");
        await startSession.mutateAsync({
          id,
          target_id: target.id,
          prompt: prompt.trim(),
          new_worktree: worktreeMode === "new" ? { name: worktreeName(title, id), type: NEW_WORKTREE_TYPE } : undefined,
        });
        setDone({
          heading: `Session started: ${title}`,
          detail: `Started in ${worktreeMode === "new" ? `a new worktree of ${project?.label}` : existing?.label}. It is listed under Now in the Timeline.`,
        });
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

  const noteMissing = !issue && !note.trim();
  const disabledReason = !step ? "Choose a next step first." : noteMissing ? "Describe what you noticed first." : draft.isPending ? "Making the draft…" : draft.isError ? "The draft could not be made." : !title.trim() ? "A title is needed." : null;
  const showFields = !issue && (editing || (!step && !done));
  const steps: FlagStep[] = issue ? (issue.status === "written" ? ["session"] : ["session", "issue"]) : ["session", "issue", "bookmark"];

  const repoSelect = (
    <div className={styles.field}>
      <label htmlFor={`${titleId}-repo`}>{step === "issue" ? "Repo for the issue" : "Repo"}</label>
      <select
        id={`${titleId}-repo`}
        className="field"
        value={project?.path ?? ""}
        onChange={(event) => {
          setRepoPath(event.target.value);
          setExistingId(null);
        }}
      >
        {projects.map((p) => (
          <option key={p.path} value={p.path}>
            {p.label}
          </option>
        ))}
      </select>
      {step === "issue" && <span className={styles.hint}>It can be a different codebase from the session&apos;s own.</span>}
    </div>
  );

  return (
    <dialog
      ref={dialogRef}
      className={styles.root}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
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
              <button type="button" className="button button-primary" onClick={onShowIssues}>
                Show in Issues
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 id={titleId}>{issue ? "Act on this issue" : "Flag an issue"}</h2>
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
                <div className={styles.field}>
                  <span className={styles.label} id={`${titleId}-tag`}>Tag</span>
                  <ButtonSelector label="Tag" hideLabel options={TAG_OPTIONS} value={tag} onChange={setTag} />
                </div>
                <div className={styles.field}>
                  <label htmlFor={`${titleId}-note`}>What did you notice?</label>
                  <textarea id={`${titleId}-note`} className="field" rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
                </div>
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
                  <input type="radio" name={`${titleId}-step`} checked={step === option} disabled={busy || noteMissing} onChange={() => chooseStep(option)} />
                  <span className={styles.optText}>
                    <b>{STEP_COPY[option].title}</b>
                    <span>{STEP_COPY[option].hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {step === "session" && (
              <div className={styles.reveal}>
                <div className={styles.field}>
                  <label htmlFor={`${titleId}-prompt`}>Prompt for the new session</label>
                  <textarea id={`${titleId}-prompt`} className={`field ${styles.mono}`} rows={8} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
                  <span className={styles.hint}>Made from the flag and the session. You can edit it.</span>
                </div>
                <div className={styles.two}>
                  {repoSelect}
                  <div className={styles.field}>
                    <span className={styles.label} id={`${titleId}-wt`}>Worktree</span>
                    <ButtonSelector
                      label="Worktree"
                      hideLabel
                      className={styles.worktreeChoice}
                      options={WORKTREE_OPTIONS.map((o) => ({ ...o, disabled: o.value === "new" && !project?.main }))}
                      value={worktreeMode}
                      onChange={setMode}
                    />
                  </div>
                </div>
                {worktreeMode === "existing" && choices.length > 0 && (
                  <div className={styles.field}>
                    <label htmlFor={`${titleId}-folder`}>Folder</label>
                    <select id={`${titleId}-folder`} className="field" value={existing?.id ?? ""} onChange={(event) => setExistingId(event.target.value)}>
                      {choices.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.kind === "project" ? `${t.label} (project folder)` : t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <span className={styles.hint}>
                  {worktreeMode === "new"
                    ? `New worktree of ${project?.label ?? "the repo"} on a new branch ${NEW_WORKTREE_TYPE}/${worktreeSlug(title)}-<issue number>. Your current checkout stays untouched.`
                    : "The session starts in the folder you chose, on its current branch."}
                </span>
              </div>
            )}
            {step === "issue" && (
              <div className={styles.reveal}>
                {repoSelect}
                <p className={styles.drafted}>
                  <Icon path={DOC_ICON} />
                  <span>Drafted from your note and the session. Nothing is created until you press Create issue.</span>
                </p>
                <div className={styles.field}>
                  <label htmlFor={`${titleId}-title`}>Title</label>
                  <input id={`${titleId}-title`} className="field" type="text" value={title} onChange={(event) => setTitle(event.target.value)} />
                </div>
                <div className={styles.field}>
                  <label htmlFor={`${titleId}-body`}>Body</label>
                  <textarea id={`${titleId}-body`} className="field" rows={8} value={body} onChange={(event) => setBody(event.target.value)} />
                </div>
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
              {step === "session" && (
                <button type="button" className="button" disabled={!prompt.trim()} onClick={() => void copyPrompt()}>
                  {copied ? "Copied" : "Copy prompt"}
                </button>
              )}
              <button
                type="button"
                className="button button-primary"
                disabled={busy || disabledReason !== null || (step === "session" && !project)}
                aria-describedby={disabledReason ? `${titleId}-why` : undefined}
                onClick={() => void submit()}
              >
                {busy ? "Working…" : error ? "Retry" : step ? STEP_COPY[step].primary : "Save flag"}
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
