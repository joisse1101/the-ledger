import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../api/client";
import { fetchTaskOutput, keys, TASK_OUTPUT_POLL_MS } from "../api/queries";
import type { TaskOutputResponse } from "../api/types";

/** A 404 is a normal state here (the output is gone), so it is returned as data, not thrown: a failed
 *  query would raise the shell's "server reported an error" banner. Other failures still throw. */
async function loadOutput(sessionId: string, taskId: string): Promise<TaskOutputResponse | null> {
  try {
    return await fetchTaskOutput(sessionId, taskId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** The output of one background task. Fetched once, and again every `TASK_OUTPUT_POLL_MS` only while
 *  the task runs (`running`); a finished task is not asked again. Polling stops when the view
 *  unmounts, and also on a 404, which means the output is gone for good. */
export function useTaskOutput(sessionId: string, taskId: string, running: boolean) {
  const query = useQuery({
    queryKey: keys.taskOutput(sessionId, taskId),
    queryFn: () => loadOutput(sessionId, taskId),
    retry: false,
    refetchInterval: (current) => (running && current.state.data !== null ? TASK_OUTPUT_POLL_MS : false),
    refetchIntervalInBackground: false,
  });
  return {
    data: query.data ?? undefined,
    isLoading: query.isLoading,
    error: query.error,
    notFound: query.data === null,
  };
}
