import { type ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMeta, useStartTerminal, useTerminalTargets } from "../../api/queries";
import type { PermissionMode, StartTerminalRequest } from "../../api/types";
import { ButtonSelector } from "../ButtonSelector";
import { runningElsewhereId, useResumeFlow } from "../sessions/ResumeDialog";
import { MODE_OPTIONS } from "./ModePicker";
import { folderName, groupByProject } from "../../lib/startTargets";
import styles from "./StartForm.module.css";

const NEW_WORKTREE = "+ new…";
const DEFAULT_WORKTREE_TYPE = "feat";

const DEFAULT_PERMISSION_MODE: PermissionMode = "default";

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

/** The pieces of the "start a session" form, for the page's inline starter and the shared dialog. */
export interface StartForm {
  fields: ReactNode;
  startButton: ReactNode;
  messages: ReactNode;
  /** The transfer dialog a continue of a session running outside the portal opens; render it once. */
  dialog: ReactNode;
  /** Clears the start request's error, for when the dialog closes. */
  reset: () => void;
}

/** The choices of the form, kept so a failed start can reopen it as it was. */
export interface StartDraft {
  projectPath: string;
  /** A target id, or the "+ new…" choice. */
  worktree: string;
  worktreeName: string;
  worktreeType: string;
  permissionMode: PermissionMode;
}

/** What pressing Start hands to `onStart`: the request, the choices behind it and the project's name. */
export interface StartAttempt {
  request: StartTerminalRequest;
  draft: StartDraft;
  label: string;
}

/** The start form's state: project, worktree, mode and the start request. Starting opens the new
 *  session's page. `labeled` puts a visible label over each picker (the phone sheet); the selects
 *  keep their own accessible names either way. `enabled` holds the targets request back until the
 *  form is wanted. */
export function useStartForm({
  labeled,
  enabled,
  onStarted,
  onStart,
  initial,
  notice,
  startLabel = "Start",
}: {
  labeled: boolean;
  enabled: boolean;
  /** Called once the session started and its page is opening, so a dialog can close. */
  onStarted?: () => void;
  /** Takes over the start: Start hands the attempt here and sends nothing itself. */
  onStart?: (attempt: StartAttempt) => void;
  /** The choices to open with, after a failed start. */
  initial?: StartDraft;
  /** One sentence shown above the buttons, as an alert (why the last start failed). */
  notice?: string | null;
  /** The Start button's text ("Try again" after a failed start). */
  startLabel?: string;
}): StartForm {
  const navigate = useNavigate();
  const targets = useTerminalTargets(enabled);
  const start = useStartTerminal();
  const resumeFlow = useResumeFlow();
  const [pickedProject, setPickedProject] = useState(initial?.projectPath ?? "");
  const [pickedWorktree, setPickedWorktree] = useState(initial?.worktree ?? "");
  const onPc = useMeta().data?.is_local === true;
  const [pickedMode, setPickedMode] = useState<PermissionMode>(initial?.permissionMode ?? DEFAULT_PERMISSION_MODE);
  const [worktreeName, setWorktreeName] = useState(initial?.worktreeName ?? "");
  const [worktreeType, setWorktreeType] = useState(initial?.worktreeType ?? DEFAULT_WORKTREE_TYPE);

  const projects = groupByProject(targets.data?.targets ?? []);
  const project = projects.find((p) => p.path === pickedProject) ?? projects[0];
  const worktreeChoices = project ? [...(project.main ? [project.main] : []), ...project.worktrees] : [];
  // A new worktree needs the project's own folder as its target, so it is offered only with one.
  const canCreate = project?.main != null;
  const worktreeId =
    (pickedWorktree === NEW_WORKTREE && canCreate) || worktreeChoices.some((t) => t.id === pickedWorktree)
      ? pickedWorktree
      : (worktreeChoices[0]?.id ?? "");
  const modeChoices = MODE_OPTIONS.filter((option) => onPc || !option.pcOnly);
  // Auto-approve is for the PC only; a pick made while the page thought it was on the PC does not carry over.
  const permissionMode = modeChoices.some((option) => option.mode === pickedMode) ? pickedMode : DEFAULT_PERMISSION_MODE;
  const creating = worktreeId === NEW_WORKTREE;
  const targetId = creating ? (project?.main?.id ?? "") : worktreeId;

  function startSession() {
    const base = { target_id: targetId, mode: "new" as const, permission_mode: permissionMode };
    const request = creating
      ? { ...base, new_worktree: { name: worktreeName.trim(), type: worktreeType.trim() } }
      : base;
    const label = worktreeChoices.find((t) => t.id === targetId)?.label ?? project?.label ?? "this folder";
    if (onStart) {
      const draft: StartDraft = {
        projectPath: project?.path ?? "",
        worktree: worktreeId,
        worktreeName,
        worktreeType,
        permissionMode,
      };
      onStart({ request, draft, label: project?.label ?? label });
      return;
    }
    start.mutate(request, {
      onSuccess: (session) => {
        navigate(`/terminals/${encodeURIComponent(session.id)}`);
        onStarted?.();
      },
      onError: (error) => {
        // Continue named a session that runs outside the portal: the dialog guides the user out of it.
        const elsewhere = runningElsewhereId(error);
        if (elsewhere !== null) resumeFlow.openTransfer({ sessionId: elsewhere, title: `Latest session in ${label}` });
      },
    });
  }

  const startDisabled = !targetId || start.isPending || (creating && worktreeName.trim() === "");
  // A continue that hit a running session opens the dialog instead of showing an error here.
  const startError =
    start.isError && runningElsewhereId(start.error) === null ? `Couldn't start: ${messageOf(start.error)}` : null;

  function withLabel(text: string, control: ReactNode) {
    if (!labeled) return control;
    return (
      <div className={styles.labeled}>
        <span className={styles.labelText} aria-hidden="true">
          {text}
        </span>
        {control}
      </div>
    );
  }

  const projectPicker = (
    <select
      className={styles.picker}
      aria-label="Project"
      value={project?.path ?? ""}
      disabled={projects.length === 0}
      onChange={(event) => {
        setPickedProject(event.target.value);
        setPickedWorktree("");
      }}
    >
      {projects.map((p) => (
        <option key={p.path} value={p.path}>
          {p.label}
        </option>
      ))}
    </select>
  );
  const worktreePicker = (
    <select
      className={styles.picker}
      aria-label="Worktree"
      value={worktreeId}
      disabled={worktreeChoices.length === 0 && !canCreate}
      onChange={(event) => setPickedWorktree(event.target.value)}
    >
      {worktreeChoices.map((choice) => (
        <option key={choice.id} value={choice.id}>
          {choice.kind === "project" ? "Project folder" : folderName(choice.path)}
        </option>
      ))}
      {canCreate && <option value={NEW_WORKTREE}>{NEW_WORKTREE}</option>}
    </select>
  );

  const fields = (
    <>
      {withLabel("Project", projectPicker)}
      {withLabel("Worktree", worktreePicker)}
      {creating && (
        <>
          <input
            className={styles.field}
            aria-label="Worktree name"
            placeholder="Name"
            value={worktreeName}
            maxLength={60}
            onChange={(event) => setWorktreeName(event.target.value)}
          />
          <input
            className={styles.field}
            aria-label="Worktree type"
            placeholder="Type, such as feat"
            value={worktreeType}
            maxLength={20}
            onChange={(event) => setWorktreeType(event.target.value)}
          />
        </>
      )}
      <ButtonSelector
        label="Ask before"
        className={labeled ? styles.mode : undefined}
        options={modeChoices.map((option) => ({ value: option.mode, label: option.label }))}
        value={permissionMode}
        onChange={setPickedMode}
      />
    </>
  );
  const startButton = (
    <button type="button" className="button button-primary" disabled={startDisabled} onClick={startSession}>
      {start.isPending ? "Starting…" : startLabel}
    </button>
  );
  const messages = (
    <>
      {targets.isSuccess && projects.length === 0 && (
        <p className={styles.empty}>No listed project has a folder to start in.</p>
      )}
      {(notice ?? startError) && (
        <p role="alert" className={styles.error}>
          {notice ?? startError}
        </p>
      )}
    </>
  );

  return { fields, startButton, messages, dialog: resumeFlow.dialog, reset: start.reset };
}
