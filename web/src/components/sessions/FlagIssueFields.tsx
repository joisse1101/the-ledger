// The flag dialog's GitHub issue: the checkbox that asks for one, then the repo and the draft.

import { useId } from "react";
type Project = { path: string; label: string };
import styles from "./FlagDialog.module.css";

export interface FlagIssueFieldsProps {
  wanted: boolean;
  onWanted: (wanted: boolean) => void;
  saving: boolean;
  projects: Project[];
  repoPath: string;
  onRepo: (path: string) => void;
  draftFailed: boolean;
  title: string;
  onTitle: (title: string) => void;
  body: string;
  onBody: (body: string) => void;
}

export function FlagIssueFields({ wanted, onWanted, saving, projects, repoPath, onRepo, draftFailed, title, onTitle, body, onBody }: FlagIssueFieldsProps) {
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
            <select id={`${id}-repo`} className="field" value={repoPath} onChange={(event) => onRepo(event.target.value)}>
              {projects.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.label}
                </option>
              ))}
            </select>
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
