// The first step of the flag dialog: what is flagged, the choice and the note.

import { useId, type ReactNode } from "react";
import {
  NOTE_NO_HANDOVER,
  isTurnRunning,
  lostPointLine,
  separateRunLine,
  wholeSessionLine,
  type ChoiceOption,
  type FlagChoice,
  type FlagSessionInfo,
  type FlagSource,
  type HandoverWay,
} from "../../lib/flagDialog";
import type { HandoverPoint } from "../../api/types";
import { NOTE_KIND_LABELS } from "../../lib/notes";
import { clock, clockWithDay } from "../../lib/timeline";
import { NoticeIcon, WarningIcon } from "./dialogIcons";
import { CommandNotInstalled, CommandPreview } from "./HandoverCommand";
import styles from "./FlagDialog.module.css";

const EXCERPT_SHOWN = 400;

/** The message, checkpoint or note that is flagged; a message's text is quoted. A whole session has none. */
function FlaggedQuote({ source }: { source: FlagSource }) {
  if (source.type === "session") return null;
  const excerpt = source.text.length > EXCERPT_SHOWN ? `${source.text.slice(0, EXCERPT_SHOWN)}…` : source.text;
  const words =
    source.type === "message"
      ? [source.role, source.time && clock(source.time)]
      : source.type === "checkpoint"
        ? [source.label, source.time && clock(source.time)]
        : ["Note by you", NOTE_KIND_LABELS[source.noteKind], clockWithDay(new Date(source.createdAt), new Date())];
  return (
    <blockquote className={styles.quote}>
      <span className={styles.quoted}>{source.type === "message" ? `“${excerpt}”` : excerpt}</span>
      <br />
      <span className={styles.muted}>{words.filter(Boolean).join(" · ")}</span>
    </blockquote>
  );
}

export interface FlagFormProps {
  source: FlagSource;
  /** A point sent with the whole session's handover. */
  point?: HandoverPoint;
  session: FlagSessionInfo | null;
  /** Why the last save failed. */
  error: string | null;
  saving: boolean;
  options: ChoiceOption[];
  choice: FlagChoice | null;
  onChoice: (choice: FlagChoice) => void;
  note: string;
  /** How a chosen Hand over would get the note written. */
  way: HandoverWay;
  /** How many times the browser refused to copy the command. */
  refusals: number;
  onNote: (note: string) => void;
  onNoteBlur: () => void;
  /** The GitHub issue controls, under the note. */
  children: ReactNode;
}

export function FlagForm({ source, point, session, error, saving, options, choice, onChoice, note, way, refusals, onNote, onNoteBlur, children }: FlagFormProps) {
  const id = useId();
  const handingOver = choice === "handover";
  const byCommand = handingOver && way === "command";
  const running = source.type !== "note" && isTurnRunning(source.session.status);
  // Nothing can be copied or run, so there is nothing to type a note for.
  const stuck = handingOver && way === "install" && running;
  const whole = byCommand ? null : wholeSessionLine(source, point);
  const lost = byCommand ? lostPointLine(source, point) : null;
  return (
    <div className={styles.form}>
      {session && (
        <div className={styles.quote}>
          <b>{session.title}</b>
          <br />
          <span className={styles.muted}>{[session.project, session.branch, session.status_label].filter(Boolean).join(" · ")}</span>
        </div>
      )}
      <FlaggedQuote source={source} />
      {error && (
        <p className={styles.alert} role="alert" data-step-focus>
          <WarningIcon />
          <span>
            <b>Not saved.</b> {error}
          </span>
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
              onChange={() => onChoice(option.choice)}
            />
            <span>
              <b>{option.label}</b>
              <small>{option.off ?? option.hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {byCommand && (
        <p className={styles.line}>
          {running
            ? "This session is Working. Copy the command and paste it now; it runs after this turn. No separate Claude run."
            : "This session is still open, so it can write its own note. No separate Claude run."}
        </p>
      )}
      {lost && <p className={styles.hint}>{lost}</p>}
      {handingOver && way === "install" && <CommandNotInstalled running={running} />}
      {handingOver && whole && !running && (
        <p className={styles.alert}>
          <NoticeIcon />
          <span>
            <b>Hands over the whole session</b>
            {whole}
          </span>
        </p>
      )}
      {!stuck && (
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
            onChange={(event) => onNote(event.target.value)}
            onBlur={onNoteBlur}
          />
        </div>
      )}
      {children}
      {byCommand && <CommandPreview note={note} refusals={refusals} />}
      {handingOver && way !== "command" && !running && <p className={styles.hint}>{separateRunLine(source)}</p>}
      {source.type === "note" && <p className={styles.hint}>{NOTE_NO_HANDOVER}</p>}
    </div>
  );
}
