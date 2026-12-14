import { type ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMeta, useStartTerminal, useTerminalTargets } from "../../api/queries";
import type { PermissionMode } from "../../api/types";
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

/** The start form's state: project, worktree, mode and the start request. Starting opens the new
 *  session's page. `labeled` puts a visible label over each picker (the phone sheet); the selects
 *  keep their own accessible names either way. `enabled` holds the targets request back until the
 *  form is wanted. */
export function useStartForm({
  labeled,
  enabled,
  onStarted,
}: {
  labeled: boolean;
  enabled: boolean;
  /** Called once the session started and its page is opening, so a dialog can close. */
  onStarted?: () => void;
}): StartForm {
  const navigate = useNavigate();
  const targets = useTerminalTargets(enabled);
  const start = useStartTerminal();
  const resumeFlow = useResumeFlow();
  const [pickedProject, setPickedProject] = useState("");
  const [pickedWorktree, setPickedWorktree] = useState("");
  const onPc = useMeta().data?.is_local === true;
  const [pickedMode, setPickedMode] = useState<PermissionMode>(DEFAULT_PERMISSION_MODE);
  const [worktreeName, setWorktreeName] = useState("");
  const [worktreeType, setWorktreeType] = useState(DEFAULT_WORKTREE_TYPE);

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
        options={modeChoices.map((option) => ({ value: option.mode, label: option.label }))}
        value={permissionMode}
        onChange={setPickedMode}
      />
    </>
  );
  const startButton = (
    <button type="button" className="button button-primary" disabled={startDisabled} onClick={startSession}>
      {start.isPending ? "Starting…" : "Start"}
    </button>
  );
  const messages = (
    <>
      {targets.isSuccess && projects.length === 0 && (
        <p className={styles.empty}>No listed project has a folder to start in.</p>
      )}
      {startError && (
        <p role="alert" className={styles.error}>
          {startError}
        </p>
      )}
    </>
  );

  return { fields, startButton, messages, dialog: resumeFlow.dialog, reset: start.reset };
}
