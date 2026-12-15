import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../api/client";
import { fetchTaskOutput, keys, TASK_OUTPUT_POLL_MS } from "../api/queries";

/** The output of one background task. Fetched once, and again every `TASK_OUTPUT_POLL_MS` only while
 *  the task runs (`running`); a finished task is not asked again. Polling stops when the view
 *  unmounts, and also on a 404, which means the output is gone for good. */
export function useTaskOutput(sessionId: string, taskId: string, running: boolean) {
  const query = useQuery({
    queryKey: keys.taskOutput(sessionId, taskId),
    queryFn: () => fetchTaskOutput(sessionId, taskId),
    retry: false,
    refetchInterval: (current) => (running && !isNotFound(current.state.error) ? TASK_OUTPUT_POLL_MS : false),
    refetchIntervalInBackground: false,
  });
  return {
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    notFound: isNotFound(query.error),
  };
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}
