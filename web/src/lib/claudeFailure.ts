export const DID_NOT_ANSWER = "Claude did not answer.";

// The server's reasons for a run where Claude ran but gave no usable answer: a timeout, a non-zero exit
// (not signed in, an error) and an empty reply. The board draws one short reason for all three.
const NO_USABLE_ANSWER = [/^Claude did not answer/, /^Claude could not be reached/, /^Claude returned no /];

/** The reason a failed run shows. A run where Claude gave no usable answer reads "Claude did not answer.",
 *  with no raw detail; any other reason (Claude Code not found, or could not be started) is shown as the
 *  server wrote it, because the user has to act on it. The stored reason is not changed. */
export function claudeFailureReason(reason: string | undefined | null): string {
  const text = (reason ?? "").trim();
  if (!text) return DID_NOT_ANSWER;
  return NO_USABLE_ANSWER.some((pattern) => pattern.test(text)) ? DID_NOT_ANSWER : text;
}
