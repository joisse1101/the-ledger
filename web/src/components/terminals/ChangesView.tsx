import type { UseQueryResult } from "@tanstack/react-query";
import type { TerminalChangesResponse } from "../../api/types";

interface Props {
  changes: UseQueryResult<TerminalChangesResponse>;
  portalId: string;
  ended: boolean;
  /** A message box is on screen, so "Ask Claude" has somewhere to put text. */
  canAsk: boolean;
  onAsk: (path: string) => void;
  /** The file whose entry should open and scroll into view. */
  focusPath?: string | null;
}

/** The files Claude changed in this session. A placeholder container until the entries are built. */
export function ChangesView(_props: Props) {
  return <div data-testid="changes-view" />;
}
