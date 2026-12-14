import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { NewSessionSheet } from "./NewSessionSheet";
import { useStartForm } from "./useStartForm";

interface NewSession {
  /** Opens the one "New session" dialog. */
  openNewSession: () => void;
}

const NewSessionContext = createContext<NewSession | null>(null);

/** The sheet with the start form; mounted only while open, so the targets are asked for then. */
function NewSessionDialog({ onClose }: { onClose: () => void }) {
  const form = useStartForm({ labeled: true, enabled: true, onStarted: onClose });
  function close() {
    form.reset();
    onClose();
  }
  return (
    <>
      <NewSessionSheet onClose={close} startButton={form.startButton}>
        {form.fields}
        {form.messages}
      </NewSessionSheet>
      {form.dialog}
    </>
  );
}

/** Owns the "New session" dialog, so the rail, the empty state and the phone toolbar open the same
 *  one through `useNewSession`. Render it once, above all three. */
export function NewSessionProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openNewSession = useCallback(() => setOpen(true), []);
  const value = useMemo(() => ({ openNewSession }), [openNewSession]);
  return (
    <NewSessionContext.Provider value={value}>
      {children}
      {open && <NewSessionDialog onClose={() => setOpen(false)} />}
    </NewSessionContext.Provider>
  );
}

export function useNewSession(): NewSession {
  const value = useContext(NewSessionContext);
  if (value === null) throw new Error("useNewSession needs a NewSessionProvider above it.");
  return value;
}
