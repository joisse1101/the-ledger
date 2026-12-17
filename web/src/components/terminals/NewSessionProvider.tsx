import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useEndTerminal, useStartTerminal } from "../../api/queries";
import { ApiError } from "../../api/client";
import { useViewportClass } from "../../hooks/useViewportClass";
import { NewSessionSheet } from "./NewSessionSheet";
import { LIMIT_SENTENCE } from "./useSessionLimit";
import { messageOf, type StartAttempt, type StartDraft, useStartForm } from "./useStartForm";

/** A start in flight, shown as a "Starting…" row. */
export interface PendingStart {
  /** The project's name. */
  label: string;
  /** Stops waiting; a session that was made anyway is ended when its answer arrives. */
  cancel: () => void;
}

interface NewSession {
  /** Opens the one "New session" dialog. */
  openNewSession: () => void;
  /** The start in flight, or null. Client state: a reload loses it. */
  pending: PendingStart | null;
}

const NewSessionContext = createContext<NewSession | null>(null);

const FOLDER_MISSING_SENTENCE = "That folder no longer exists";
const WORKTREE_EXISTS_SENTENCE = "Couldn't make the worktree. That name is taken.";

/** The one sentence a failed start shows, from the server's `reason`, else its own message. */
export function startFailureSentence(error: unknown): string {
  const reason = error instanceof ApiError ? error.reason : undefined;
  if (reason === "folder_missing") return FOLDER_MISSING_SENTENCE;
  if (reason === "worktree_exists") return WORKTREE_EXISTS_SENTENCE;
  if (reason === "limit") return LIMIT_SENTENCE;
  return messageOf(error);
}

/** What the dialog opens with: nothing the first time, the last choices and why they failed after. */
interface DialogState {
  draft?: StartDraft;
  notice: string | null;
}

/** The sheet (phone) or centred dialog (medium and wide) with the start form; mounted only while open, so the targets are asked for then. */
function NewSessionDialog({
  state,
  onStart,
  onClose,
}: {
  state: DialogState;
  onStart: (attempt: StartAttempt) => void;
  onClose: () => void;
}) {
  const isNarrow = useViewportClass() === "narrow";
  const form = useStartForm({
    labeled: true,
    enabled: true,
    onStart,
    initial: state.draft,
    notice: state.notice,
    startLabel: state.notice === null ? "Start" : "Try again",
  });
  function close() {
    form.reset();
    onClose();
  }
  return (
    <>
      <NewSessionSheet variant={isNarrow ? "sheet" : "dialog"} onClose={close} startButton={form.startButton}>
        {form.fields}
        {form.messages}
      </NewSessionSheet>
      {form.dialog}
    </>
  );
}

/** Owns the "New session" dialog and the start in flight, so the rail, the empty state and the phone
 *  toolbar open the same dialog through `useNewSession`, and the rail and the phone list show the same
 *  "Starting…" row. Render it once, above all of them, inside the router and the query client. */
export function NewSessionProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const startTerminal = useStartTerminal();
  const endTerminal = useEndTerminal();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [pending, setPending] = useState<PendingStart | null>(null);
  const nextId = useRef(0);
  const cancelled = useRef(new Set<number>());
  const openNewSession = useCallback(() => setDialog({ notice: null }), []);

  function begin({ request, draft, label }: StartAttempt) {
    const id = nextId.current++;
    setDialog(null);
    setPending({
      label,
      cancel: () => {
        cancelled.current.add(id);
        setPending(null);
      },
    });
    startTerminal.mutateAsync(request).then(
      (session) => {
        if (cancelled.current.delete(id)) {
          // The host made the session after all; the user said Cancel, so it is ended.
          endTerminal.mutate(session.id);
          return;
        }
        setPending(null);
        navigate(`/terminals/${encodeURIComponent(session.id)}`);
      },
      (error: unknown) => {
        if (cancelled.current.delete(id)) return;
        setPending(null);
        // A dialog the user opened while this start was in flight stays as it is: it holds their newer draft.
        setDialog((current) => current ?? { draft, notice: startFailureSentence(error) });
      },
    );
  }

  const value = useMemo(() => ({ openNewSession, pending }), [openNewSession, pending]);
  return (
    <NewSessionContext.Provider value={value}>
      {children}
      {dialog && <NewSessionDialog state={dialog} onStart={begin} onClose={() => setDialog(null)} />}
    </NewSessionContext.Provider>
  );
}

export function useNewSession(): NewSession {
  const value = useContext(NewSessionContext);
  if (value === null) throw new Error("useNewSession needs a NewSessionProvider above it.");
  return value;
}
