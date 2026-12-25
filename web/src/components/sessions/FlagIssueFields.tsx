// The flag dialog's GitHub issue: the checkbox that asks for one, then the repo and the draft.

import { useId, type RefObject } from "react";
import { WarningIcon } from "./dialogIcons";
type Project = { path: string; label: string };
import styles from "./FlagDialog.module.css";

export interface FlagIssueFieldsProps {
  wanted: boolean;
  onWanted: (wanted: boolean) => void;
  saving: boolean;
  projects: Project[];
  repoPath: string;
  onRepo: (path: string) => void;
  /** The session's project is chosen from the start; without that the choice starts at "Choose a repo". */
  ownRepo: boolean;
  /** Save was pressed with no repo chosen. */
  repoMissing: boolean;
  repoRef: RefObject<HTMLSelectElement | null>;
  draftFailed: boolean;
  title: string;
  onTitle: (title: string) => void;
  body: string;
  onBody: (body: string) => void;
}

export function FlagIssueFields({ wanted, onWanted, saving, projects, repoPath, onRepo, ownRepo, repoMissing, repoRef, draftFailed, title, onTitle, body, onBody }: FlagIssueFieldsProps) {
  const id = useId();
  return (
    <>
      <label className={wanted ? `${styles.opt} ${styles.on}` : styles.opt}>
        <input type="checkbox" checked={wanted} disabled={saving} onChange={(event) => onWanted(event.target.checked)} />
        <span>
          <b>Also create a GitHub issue (optional)</b>
          <small>{wanted ? "Nothing is created until you press the button below." : "You choose the repo and check the draft before it is created."}</small>
        </span>
      </label>
      {wanted && (
        <>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-repo`}>
              Repo
            </label>
            <select
              ref={repoRef}
              id={`${id}-repo`}
              className="field"
              value={repoPath}
              aria-invalid={repoMissing}
              aria-describedby={repoMissing ? `${id}-repo-reason` : undefined}
              onChange={(event) => onRepo(event.target.value)}
            >
              {!ownRepo && <option value="">Choose a repo</option>}
              {projects.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.label}
                </option>
              ))}
            </select>
            {repoMissing && (
              <p id={`${id}-repo-reason`} className={styles.reason} role="alert">
                <WarningIcon />
                <span>Choose a repo.</span>
              </p>
            )}
            <span className={styles.hint}>Anyone who can see the repo can see the issue.</span>
          </div>
          {draftFailed && (
            <p className={styles.hint} role="status">
              The draft could not be made. Write the title and body yourself.
            </p>
          )}
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-title`}>
              Title
            </label>
            <input id={`${id}-title`} className="field" type="text" value={title} onChange={(event) => onTitle(event.target.value)} />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-body`}>
              Body
            </label>
            <textarea id={`${id}-body`} className="field" rows={4} value={body} onChange={(event) => onBody(event.target.value)} />
          </div>
        </>
      )}
    </>
  );
}
