import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import {
  useCreateMcpKey,
  useMcpKeys,
  useMeta,
  useOpenWorkoutsFolder,
  useRevokeMcpKey,
  useSaveRemoteDuration,
  useSaveScratchFolders,
  useSaveSettings,
  useSaveQuietMinutes,
  useSaveWidgetAfkMinutes,
  useSaveWidgetBreakMinutes,
  useSaveWidgetMaxProjects,
  useSettings,
} from "../api/queries";
import type { CreatedMcpKey, McpKey } from "../api/types";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { McpKeyDialog } from "../components/McpKeyDialog";
import { FolderListCard } from "./FolderListCard";
import { Tooltip } from "../components/Tooltip";
import { formatDateTime } from "../lib/format";
import { describeInstance } from "../lib/instanceCopy";
import styles from "./SettingsPage.module.css";

/** The personal workouts folder, relative to the repo. The widget and the server build the same path. */
const PERSONAL_WORKOUTS_FOLDER = "widget/workouts/mine";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

/** Settings for the machine running the app. Exists only for a browser on that machine - the
 *  navigation hides it elsewhere and the server refuses its requests, so any other device that
 *  opens this address is sent home. */
export function SettingsPage() {
  const meta = useMeta();
  const isLocal = meta.data?.is_local === true;
  const settings = useSettings(isLocal);
  const save = useSaveSettings();
  const saveScratch = useSaveScratchFolders();
  const saveWidget = useSaveWidgetMaxProjects();
  const saveAfk = useSaveWidgetAfkMinutes();
  // Null until the user types, so the field follows the saved number (including after a reload).
  const [maxProjectsDraft, setMaxProjectsDraft] = useState<string | null>(null);
  const [afkMinutesDraft, setAfkMinutesDraft] = useState<string | null>(null);
  const saveBreak = useSaveWidgetBreakMinutes();
  const openFolder = useOpenWorkoutsFolder();
  const [breakMinutesDraft, setBreakMinutesDraft] = useState<string | null>(null);
  const saveRemote = useSaveRemoteDuration();
  const [remoteHoursDraft, setRemoteHoursDraft] = useState<string | null>(null);
  const saveQuiet = useSaveQuietMinutes();
  const [quietMinutesDraft, setQuietMinutesDraft] = useState<string | null>(null);
  const mcpKeys = useMcpKeys(isLocal);
  const createKey = useCreateMcpKey();
  const revokeKey = useRevokeMcpKey();
  const [keyName, setKeyName] = useState("");
  const [keyNameError, setKeyNameError] = useState<string | null>(null);
  // The new key's value lives here only, until the dialog is dismissed: never in the query cache or storage.
  const [createdKey, setCreatedKey] = useState<CreatedMcpKey | null>(null);
  const [revoking, setRevoking] = useState<McpKey | null>(null);
  if (meta.data && !isLocal) return <Navigate to="/" replace />;
  if (!meta.data) return null;

  const about = describeInstance(meta.data.instance);
  const folders = settings.data?.worktree_folders ?? [];
  const builtInPaths = folders.filter((folder) => folder.built_in).map((folder) => folder.path);
  const userFolders = folders.filter((folder) => !folder.built_in).map((folder) => folder.path);
  const scratchFolders = (settings.data?.scratch_folders ?? []).map((folder) => folder.path);

  const maxProjects = maxProjectsDraft ?? String(settings.data?.widget.max_projects ?? "");

  function onSaveWidget(event: FormEvent) {
    event.preventDefault();
    saveWidget.mutate(Number(maxProjects), {
      onSuccess: () => setMaxProjectsDraft(null),
    });
  }

  const afkMinutes = afkMinutesDraft ?? String(settings.data?.widget.afk_minutes ?? "");

  function onSaveAfk(event: FormEvent) {
    event.preventDefault();
    saveAfk.mutate(Number(afkMinutes), {
      onSuccess: () => setAfkMinutesDraft(null),
    });
  }

  const breakMinutes = breakMinutesDraft ?? String(settings.data?.widget.break_minutes ?? "");

  function onSaveBreak(event: FormEvent) {
    event.preventDefault();
    saveBreak.mutate(Number(breakMinutes), {
      onSuccess: () => setBreakMinutesDraft(null),
    });
  }

  const remoteHours = remoteHoursDraft ?? String(settings.data?.remote.duration_hours ?? "");

  function onSaveRemote(event: FormEvent) {
    event.preventDefault();
    saveRemote.mutate(Number(remoteHours), {
      onSuccess: () => setRemoteHoursDraft(null),
    });
  }

  const quietMinutes = quietMinutesDraft ?? String(settings.data?.session_status.quiet_minutes ?? "");

  function onSaveQuiet(event: FormEvent) {
    event.preventDefault();
    saveQuiet.mutate(Number(quietMinutes), {
      onSuccess: () => setQuietMinutesDraft(null),
    });
  }

  function onCreateKey(event: FormEvent) {
    event.preventDefault();
    const name = keyName.trim();
    if (!name) {
      setKeyNameError("Give the key a name.");
      return;
    }
    setKeyNameError(null);
    createKey.mutate(name, {
      onSuccess: (created) => {
        setCreatedKey(created);
        setKeyName("");
      },
    });
  }

  function onConfirmRevoke() {
    if (!revoking) return;
    revokeKey.mutate(revoking.id, { onSuccess: () => setRevoking(null) });
  }

  const keyList = mcpKeys.data?.keys ?? [];
  const keyFormError = keyNameError ?? (createKey.isError ? messageOf(createKey.error) : null);

  return (
    <section className={styles.page}>
      <h1>Settings</h1>

      <div className={styles.grid}>
        <section className={styles.card} aria-labelledby="about-heading">
          <h2 id="about-heading" className={styles.heading}>
            About this copy
          </h2>
          <p className={styles.hint}>{about.summary}</p>
          <dl className={styles.facts}>
            <dt>Version</dt>
            <dd>
              <code>{about.version}</code>
              {about.versionNote && <>{" "}<span className={styles.badge}>{about.versionNote}</span></>}
            </dd>
            <dt>Commit</dt>
            <dd>
              <code>{about.commit}</code>
            </dd>
          </dl>
        </section>

        <FolderListCard
          id="worktree"
          title="Worktree folders"
          tooltipLabel="worktree folders"
          tooltip={
            "Folders inside a repo where its git worktrees live, such as '.trees'. A session started in '<repo>/<folder>/<name>' counts toward its repo instead of showing up as a project of its own. This applies to every repo, and takes effect at once."
          }
          hint="Folders inside a repo where its git worktrees live."
          builtIn={builtInPaths}
          folders={userFolders}
          addLabel="Add a folder"
          placeholder=".trees"
          save={save}
          settingsPending={settings.isPending}
          loadError={settings.isError ? messageOf(settings.error) : null}
        />

        <FolderListCard
          id="scratch"
          title="Scratch folders"
          tooltipLabel="scratch folders"
          tooltip={
            "Folders inside a repo where throwaway test or spike runs live, such as '.scratch'. A session started in '<repo>/<folder>/<name>' counts toward its repo, shown as 'scratch <name>' on the project's charts, instead of showing up as a project of its own. A folder can be a worktree folder or a scratch folder, not both. This applies to every repo, and takes effect at once."
          }
          hint="Sessions started inside one of these folders of a repo, such as <repo>/.scratch/<name>, count under that repo's project, shown as 'scratch <name>'."
          folders={scratchFolders}
          addLabel="Add a scratch folder"
          addButtonLabel="Add scratch folder"
          placeholder=".scratch"
          save={saveScratch}
          settingsPending={settings.isPending}
        />

        <section className={styles.card} aria-labelledby="widget-heading">
          <h2 id="widget-heading" className={styles.heading}>
            Desktop widget
          </h2>
          {/* noValidate: the server's reason is shown inline, like the folder form's, not the browser's balloon. */}
          <form className={styles.add} onSubmit={onSaveWidget} noValidate>
            <div className={styles.labelRow}>
              <label htmlFor="widget-max-projects">Projects shown (1 to 10)</label>
              <Tooltip
                label="projects shown"
                size="sm"
                tooltip="How many projects the widget lists when you hover its Ledger button. It lists GitHub projects with the most open issues and pull requests first, and shows how many more there are. The widget picks the change up within a minute."
              />
            </div>
            <div className={styles.addRow}>
              <input
                id="widget-max-projects"
                aria-invalid={saveWidget.isError || undefined}
                aria-describedby={saveWidget.isError ? "widget-max-projects-error" : undefined}
                className={`field ${styles.number}`}
                type="number"
                min={1}
                max={10}
                step={1}
                value={maxProjects}
                disabled={saveWidget.isPending || settings.isPending}
                onChange={(event) => setMaxProjectsDraft(event.target.value)}
              />
              <button type="submit" className="button" disabled={saveWidget.isPending || settings.isPending}>
                Save
              </button>
            </div>
          </form>
          {saveWidget.isError && (
            <p role="alert" id="widget-max-projects-error">
              {messageOf(saveWidget.error)}
            </p>
          )}
          {saveWidget.isSuccess && maxProjectsDraft === null && (
            <p role="status" className="detail-caption">
              Saved
            </p>
          )}

          <form className={styles.add} onSubmit={onSaveAfk} noValidate>
            <div className={styles.labelRow}>
              <label htmlFor="widget-afk-minutes">AFK minutes (1 to 240)</label>
              <Tooltip
                label="AFK minutes"
                size="sm"
                tooltip="How long the widget's AFK switch stays on after you turn it on. While it is on, the chime sounds play even if you are at the keyboard. A new number applies the next time you turn the switch on, not to one already on."
              />
            </div>
            <div className={styles.addRow}>
              <input
                id="widget-afk-minutes"
                aria-invalid={saveAfk.isError || undefined}
                aria-describedby={saveAfk.isError ? "widget-afk-minutes-error" : undefined}
                className={`field ${styles.number}`}
                type="number"
                min={1}
                max={240}
                step={1}
                value={afkMinutes}
                disabled={saveAfk.isPending || settings.isPending}
                onChange={(event) => setAfkMinutesDraft(event.target.value)}
              />
              <button
                type="submit"
                className="button"
                aria-label="Save AFK minutes"
                disabled={saveAfk.isPending || settings.isPending}
              >
                Save
              </button>
            </div>
          </form>
          {saveAfk.isError && (
            <p role="alert" id="widget-afk-minutes-error">
              {messageOf(saveAfk.error)}
            </p>
          )}
          {saveAfk.isSuccess && afkMinutesDraft === null && (
            <p role="status" className="detail-caption">
              Saved
            </p>
          )}
        </section>

        <section className={styles.card} aria-labelledby="break-heading">
          <h2 id="break-heading" className={styles.heading}>
            Break workouts
          </h2>
          <form className={styles.add} onSubmit={onSaveBreak} noValidate>
            <div className={styles.labelRow}>
              <label htmlFor="widget-break-minutes">Break minutes (1 to 240)</label>
              <Tooltip
                label="break minutes"
                size="sm"
                tooltip="After this many minutes of work, with the AFK switch off, the widget opens a break window with a random workout. A new number applies to the count already running; the widget takes it within about 30 seconds."
              />
            </div>
            <div className={styles.addRow}>
              <input
                id="widget-break-minutes"
                aria-invalid={saveBreak.isError || undefined}
                aria-describedby={saveBreak.isError ? "widget-break-minutes-error" : undefined}
                className={`field ${styles.number}`}
                type="number"
                min={1}
                max={240}
                step={1}
                value={breakMinutes}
                disabled={saveBreak.isPending || settings.isPending}
                onChange={(event) => setBreakMinutesDraft(event.target.value)}
              />
              <button
                type="submit"
                className="button"
                aria-label="Save break minutes"
                disabled={saveBreak.isPending || settings.isPending}
              >
                Save
              </button>
            </div>
          </form>
          {saveBreak.isError && (
            <p role="alert" id="widget-break-minutes-error">
              {messageOf(saveBreak.error)}
            </p>
          )}
          {saveBreak.isSuccess && breakMinutesDraft === null && (
            <p role="status" className="detail-caption">
              Saved
            </p>
          )}

          <p className={`${styles.hint} ${styles.folderHint}`}>Your own workout videos or image folders go here and join the starter workouts.</p>
          <div className={`${styles.addRow} ${styles.folderRow}`}>
            <code className={styles.path}>{PERSONAL_WORKOUTS_FOLDER}</code>
            <button
              type="button"
              className="button"
              disabled={openFolder.isPending}
              onClick={() => openFolder.mutate()}
            >
              Open folder
            </button>
          </div>
          {openFolder.isError && <p role="alert">{messageOf(openFolder.error)}</p>}
        </section>

        <section className={styles.card} aria-labelledby="claude-calls-heading">
          <h2 id="claude-calls-heading" className={styles.heading}>
            Claude calls
          </h2>
          <p className={styles.hint}>
            The Ledger calls Claude only when you ask. Each run shows an estimate first and counts against your
            Claude plan. This card is information only: there is nothing to save here.
          </p>
        </section>

        <section className={styles.card} aria-labelledby="remote-heading">
          <h2 id="remote-heading" className={styles.heading}>
            Remote mode
          </h2>
          <form className={styles.add} onSubmit={onSaveRemote} noValidate>
            <div className={styles.labelRow}>
              <label htmlFor="remote-hours">Remote hours (1 to 24)</label>
              <Tooltip
                label="remote hours"
                size="sm"
                tooltip="How long Remote mode stays on after it becomes ready, then it turns itself off. A new number applies the next time Remote mode is turned on; a Remote mode already on keeps its original expiry."
              />
            </div>
            <div className={styles.addRow}>
              <input
                id="remote-hours"
                aria-invalid={saveRemote.isError || undefined}
                aria-describedby={saveRemote.isError ? "remote-hours-error" : undefined}
                className={`field ${styles.number}`}
                type="number"
                min={1}
                max={24}
                step={1}
                value={remoteHours}
                disabled={saveRemote.isPending || settings.isPending}
                onChange={(event) => setRemoteHoursDraft(event.target.value)}
              />
              <button
                type="submit"
                className="button"
                aria-label="Save remote hours"
                disabled={saveRemote.isPending || settings.isPending}
              >
                Save
              </button>
            </div>
          </form>
          {saveRemote.isError && (
            <p role="alert" id="remote-hours-error">
              {messageOf(saveRemote.error)}
            </p>
          )}
          {saveRemote.isSuccess && remoteHoursDraft === null && (
            <p role="status" className="detail-caption">
              Saved
            </p>
          )}
        </section>

        <section className={styles.card} aria-labelledby="session-status-heading">
          <h2 id="session-status-heading" className={styles.heading}>
            Session status
          </h2>
          <form className={styles.add} onSubmit={onSaveQuiet} noValidate>
            <div className={styles.labelRow}>
              <label htmlFor="quiet-minutes">Quiet after (1 to 240 minutes)</label>
              <Tooltip
                label="quiet after"
                size="sm"
                tooltip="A working session shows a Quiet warning when neither its transcript nor its subagents' transcripts have changed for this long. A long command can be silent and healthy, so Quiet is a hint, never an error."
              />
            </div>
            <div className={styles.addRow}>
              <input
                id="quiet-minutes"
                aria-invalid={saveQuiet.isError || undefined}
                aria-describedby={saveQuiet.isError ? "quiet-minutes-error" : undefined}
                className={`field ${styles.number}`}
                type="number"
                min={1}
                max={240}
                step={1}
                value={quietMinutes}
                disabled={saveQuiet.isPending || settings.isPending}
                onChange={(event) => setQuietMinutesDraft(event.target.value)}
              />
              <button
                type="submit"
                className="button"
                aria-label="Save quiet after"
                disabled={saveQuiet.isPending || settings.isPending}
              >
                Save
              </button>
            </div>
            <p className={styles.hint}>Default 30. Applies to Working and Working in background sessions.</p>
          </form>
          {saveQuiet.isError && (
            <p role="alert" id="quiet-minutes-error">
              {messageOf(saveQuiet.error)}
            </p>
          )}
          {saveQuiet.isSuccess && quietMinutesDraft === null && (
            <p role="status" className="detail-caption">
              Saved
            </p>
          )}
        </section>

        <section className={styles.card} aria-labelledby="mcp-heading">
          <h2 id="mcp-heading" className={styles.heading}>
            MCP keys
            <Tooltip
              label="MCP keys"
              tooltip="A key lets an MCP client on another device read your sessions and transcripts through the gateway, only while Remote mode is on. The key is shown once when you create it. Revoke one and its client is refused from its next request."
            />
          </h2>
          <p className={styles.hint}>Keys for MCP clients on other devices.</p>

          {mcpKeys.isError && <p role="alert">Couldn't load the keys: {messageOf(mcpKeys.error)}</p>}

          <ul className={styles.list} aria-label="MCP keys">
            {keyList.map((key) => (
              <li key={key.id} className={styles.row}>
                <div className={styles.keyInfo}>
                  <strong>{key.name}</strong>
                  <span className={styles.badge}>
                    Created {formatDateTime(key.created_at)} · Last used{" "}
                    {key.last_used ? formatDateTime(key.last_used) : "never"}
                  </span>
                </div>
                <button
                  type="button"
                  className="button button-danger"
                  aria-label={`Revoke ${key.name}`}
                  onClick={() => {
                    revokeKey.reset();
                    setRevoking(key);
                  }}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>

          {/* noValidate: the reason is shown inline, like the folder form's, not the browser's balloon. */}
          <form className={styles.add} onSubmit={onCreateKey} noValidate>
            <label htmlFor="mcp-key-name">Key name</label>
            <div className={styles.addRow}>
              <input
                id="mcp-key-name"
                className="field"
                type="text"
                value={keyName}
                placeholder="laptop"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={keyFormError !== null}
                disabled={createKey.isPending}
                onChange={(event) => {
                  setKeyName(event.target.value);
                  setKeyNameError(null);
                  createKey.reset();
                }}
              />
              <button type="submit" className="button" disabled={createKey.isPending}>
                Create key
              </button>
            </div>
          </form>
          {keyFormError && <p role="alert">{keyFormError}</p>}
        </section>
      </div>

      <McpKeyDialog created={createdKey} onClose={() => setCreatedKey(null)} />
      <ConfirmDialog
        open={revoking !== null}
        title="Revoke this key?"
        confirmLabel="Revoke"
        pending={revokeKey.isPending}
        error={revokeKey.isError ? messageOf(revokeKey.error) : null}
        onConfirm={onConfirmRevoke}
        onCancel={() => setRevoking(null)}
      >
        <p>
          Revoke <strong>{revoking?.name}</strong>? Any client using it is refused from its next request.
        </p>
      </ConfirmDialog>
    </section>
  );
}
