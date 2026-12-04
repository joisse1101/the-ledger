import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import {
  useCreateMcpKey,
  useMcpKeys,
  useMeta,
  useOpenWorkoutsFolder,
  useRevokeMcpKey,
  useSaveRemoteDuration,
  useSaveSettings,
  useSaveWidgetAfkMinutes,
  useSaveWidgetBreakMinutes,
  useSaveWidgetMaxProjects,
  useSettings,
} from "../api/queries";
import type { CreatedMcpKey, McpKey } from "../api/types";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { McpKeyDialog } from "../components/McpKeyDialog";
import { Tooltip } from "../components/Tooltip";
import { formatDateTime } from "../lib/format";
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
  const saveWidget = useSaveWidgetMaxProjects();
  const saveAfk = useSaveWidgetAfkMinutes();
  const [draft, setDraft] = useState("");
  // Null until the user types, so the field follows the saved number (including after a reload).
  const [maxProjectsDraft, setMaxProjectsDraft] = useState<string | null>(null);
  const [afkMinutesDraft, setAfkMinutesDraft] = useState<string | null>(null);
  const saveBreak = useSaveWidgetBreakMinutes();
  const openFolder = useOpenWorkoutsFolder();
  const [breakMinutesDraft, setBreakMinutesDraft] = useState<string | null>(null);
  const saveRemote = useSaveRemoteDuration();
  const [remoteHoursDraft, setRemoteHoursDraft] = useState<string | null>(null);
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

  const folders = settings.data?.worktree_folders ?? [];
  const builtIn = folders.filter((folder) => folder.built_in);
  const userFolders = folders.filter((folder) => !folder.built_in).map((folder) => folder.path);

  function onAdd(event: FormEvent) {
    event.preventDefault();
    save.mutate([...userFolders, draft], { onSuccess: () => setDraft("") });
  }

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
        <section className={styles.card} aria-labelledby="worktree-heading">
          <h2 id="worktree-heading" className={styles.heading}>
            Worktree folders
            <Tooltip
              label="worktree folders"
              tooltip={
                "Folders inside a repo where its git worktrees live, such as '.trees'. A session started in '<repo>/<folder>/<name>' counts toward its repo instead of showing up as a project of its own. This applies to every repo, and takes effect at once."
              }
            />
          </h2>
          <p className={styles.hint}>Folders inside a repo where its git worktrees live.</p>

          {settings.isError && <p role="alert">Couldn't load the settings: {messageOf(settings.error)}</p>}

          <ul className={styles.list} aria-label="Worktree folders">
            {builtIn.map((folder) => (
              <li key={folder.path} className={styles.row}>
                <code className={styles.path}>{folder.path}</code>
                <span className={styles.badge}>Built in</span>
              </li>
            ))}
            {userFolders.map((path) => (
              <li key={path} className={styles.row}>
                <code className={styles.path}>{path}</code>
                <button
                  type="button"
                  className="button button-danger"
                  disabled={save.isPending}
                  aria-label={`Remove ${path}`}
                  onClick={() => save.mutate(userFolders.filter((folder) => folder !== path))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>

          <form className={styles.add} onSubmit={onAdd}>
            <label htmlFor="worktree-folder">Add a folder</label>
            <div className={styles.addRow}>
              <input
                id="worktree-folder"
                className="field"
                type="text"
                value={draft}
                placeholder=".trees"
                autoComplete="off"
                spellCheck={false}
                disabled={save.isPending}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit" className="button" disabled={save.isPending || settings.isPending}>
                Add
              </button>
            </div>
          </form>

          {save.isPending && (
            <p role="status" className={styles.hint}>
              Saving and re-filing sessions…
            </p>
          )}
          {save.isError && <p role="alert">{messageOf(save.error)}</p>}
        </section>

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
          {saveWidget.isError && <p role="alert">{messageOf(saveWidget.error)}</p>}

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
          {saveAfk.isError && <p role="alert">{messageOf(saveAfk.error)}</p>}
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
          {saveBreak.isError && <p role="alert">{messageOf(saveBreak.error)}</p>}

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
          {saveRemote.isError && <p role="alert">{messageOf(saveRemote.error)}</p>}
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
