// The status check of one follow-up's linked issues. What the last check did is about this page only, so it is
// held in the query client under the follow-up's id, and is gone after a reload.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { NetworkError } from "../../api/client";
import { keys, useCheckIssues } from "../../api/queries";
import { LINKS_UNREACHABLE, checkedSaid } from "../../lib/linkedIssues";

export interface IssueCheckState {
  /** A check is running. */
  busy: boolean;
  /** The last check reached no server, so the statuses are older ones. */
  unreached: boolean;
  /** Why the last check got no answer: the Ledger did not answer, or refused. Empty otherwise. */
  failure: string;
  /** The offer to mark it done was put off until the next check. */
  dismissed: boolean;
  /** What a screen reader is told. */
  said: string;
}

const IDLE: IssueCheckState = { busy: false, unreached: false, failure: "", dismissed: false, said: "" };

/** Why a request about linked issues failed, in words. */
export function linkFailure(error: Error): string {
  return error instanceof NetworkError ? LINKS_UNREACHABLE : error.message;
}

export function useIssueCheck(followUpId: number) {
  const client = useQueryClient();
  const request = useCheckIssues();
  const key = keys.issueCheck(followUpId);
  const { data: state = IDLE } = useQuery({
    queryKey: key,
    queryFn: () => IDLE,
    initialData: IDLE,
    enabled: false,
    gcTime: Infinity,
  });
  const patch = (over: Partial<IssueCheckState>) =>
    client.setQueryData<IssueCheckState>(key, (old) => ({ ...(old ?? IDLE), ...over }));

  /** Settles once the answer is there, also when the view that asked is gone. Does nothing while one runs. */
  async function check(): Promise<void> {
    if (client.getQueryData<IssueCheckState>(key)?.busy) return;
    patch({ busy: true, failure: "", said: "Checking…" });
    try {
      const answer = await request.mutateAsync(followUpId);
      const said = answer.reached ? checkedSaid(answer.follow_up.issues) : "";
      patch({ busy: false, unreached: !answer.reached, dismissed: false, said });
    } catch (error) {
      patch({ busy: false, failure: linkFailure(error as Error), said: "" });
    }
  }

  return {
    ...state,
    check,
    dismiss: () => patch({ dismissed: true }),
    say: (said: string) => patch({ said }),
  };
}

export type IssueCheck = ReturnType<typeof useIssueCheck>;
