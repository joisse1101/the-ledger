import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { LIVE_POLL_MS, useDeleteSession, useMeta, useSession, useSessionOrigin } from "../../api/queries";
import type { Compaction, SessionDetail, SessionRecap, SessionResponse, SubagentNode, Turn } from "../../api/types";
import { formatContext, formatCost, formatCount, formatDateTime, formatText, formatTime } from "../../lib/format";
import { responseRows } from "../../lib/contextBreakdown";
import { humanizeTokens } from "../../lib/tokens";
import { CostFigure } from "../CostFigure";
import { CloseIcon } from "../icons";
import { ContextBreakdownPanel } from "./ContextBreakdownPanel";
import { useSessionNote } from "./QuickNote";
import { ContinueButton, handoverContinue } from "./ContinueButton";
import { ContinueDialog } from "./ContinueDialog";
import { StatusBadge } from "./StatusBadge";
import { useReadHandover } from "./HandoverText";
import { HandoverIssueLine, ResumesChip } from "./HandoverIssueLine";
import { CopyResumeButton, ResumeStatusLine, resumeCommandText, showsResumeCommand, useCopyResume } from "./CopyResumeCommand";
import { FlagDialog } from "./FlagDialog";
import { MessagesSection } from "./MessagesSection";
import { TokensChart } from "./TokensChart";

export interface SessionDialogProps {
  /** null when no session is selected: the dialog stays mounted, but closed. */
  sessionId: string | null;
  onClose: () => void;
  /** Opens another session's card, for the "Started by" link and a child session in Helpers. */
  onOpenSession: (sessionId: string) => void;
  /** The message a deep link asks for (`?message=<index>`): its page loads and it is scrolled to. */
  focusMessage?: number | null;
  /** Opens a follow-up's trail, or the Follow-ups list without an id. Closes the card. */
  onShowIssues?: (issueId?: number) => void;
  /** Open with the handover text showing (`?handover=1`, the Read handover link of a list row). */
  showHandover?: boolean;
}

function compactionCaptions(detail: SessionDetail): string[] {
  return detail.compactions.map((c) => {
    const was = c.pre_tokens ? `, was ${humanizeTokens(c.pre_tokens)}` : "";
    const how = c.trigger ? ` (${c.trigger})` : "";
    return `Compacted${how} after response ${c.position}${was}`;
  });
}

interface HistoryRow {
  number: number;
  time: string;
  new: number;
  cacheRead: number;
  cacheWritten: number;
  output: number;
  note: string;
}

function historyRows(turns: Turn[], compactions: Compaction[]): HistoryRow[] {
  const compactedBefore = new Set(compactions.map((c) => c.position));
  return turns.map((turn, index) => {
    const notes: string[] = [];
    if (compactedBefore.has(index)) notes.push("compacted before this response");
    if (turn.cache_miss) notes.push("cache miss");
    return {
      number: index + 1,
      time: formatTime(turn.timestamp),
      new: turn.new,
      cacheRead: turn.cache_read,
      cacheWritten: turn.cache_written,
      output: turn.output,
      note: notes.join(", "),
    };
  });
}

/** A text block cut to three lines with an ellipsis; the full text is the tooltip. */
function ClampedText({ text, strong }: { text: string; strong?: boolean }) {
  return (
    <p className={strong ? "clamp3 first-prompt" : "clamp3"} title={text}>
      {text}
    </p>
  );
}

function StatGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="session-recap-group">
      <dl>{children}</dl>
    </div>
  );
}

function Stat({ label, headline, children }: { label: string; headline?: boolean; children: ReactNode }) {
  return (
    <div className={headline ? "session-recap-stat session-recap-headline" : "session-recap-stat"}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function countSubagents(nodes: SubagentNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countSubagents(node.children), 0);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The sentence under the stats that says what the Cost group's figures include. */
function costNote(subagentCount: number, childCount: number, childrenCost: number | null): string {
  const parts: string[] = [];
  if (subagentCount > 0) parts.push(`Cost includes the ${plural(subagentCount, "subagent", "subagents")}.`);
  if (childCount > 0) {
    const added = childrenCost == null ? "" : ` (${formatCost(childrenCost)})`;
    parts.push(`Total with children adds ${plural(childCount, "child session", "child sessions")}${added}.`);
  }
  return parts.join(" ");
}

function Recap({ response, recap, onOpenSession }: { response: SessionResponse; recap: SessionRecap; onOpenSession: (id: string) => void }) {
  const { parent, subagents, children, total_with_children: total } = response;
  const hasSummary = recap.last_message || recap.first_prompt;
  const hasChildren = children.length > 0;
  const subagentCount = countSubagents(subagents);
  const ownCost =
    recap.cost == null ? null : (
      <CostFigure
        label={formatCost(recap.cost)}
        source={recap.cost_source}
        unpricedModels={recap.unpriced_models}
        costStateFlagged={recap.cost_state_flagged}
      />
    );
  const note = costNote(subagentCount, children.length, total != null && recap.cost != null ? total - recap.cost : null);

  return (
    <div className="session-recap">
      {parent && (
        <p className="started-by">
          <span className="muted">Started by </span>
          <button type="button" className="linkbtn" onClick={() => onOpenSession(parent.session_id)}>
            {parent.title || parent.session_id}
          </button>
        </p>
      )}
      {recap.first_prompt && (
        <>
          <p className="detail-caption">First prompt</p>
          <ClampedText text={recap.first_prompt} strong />
        </>
      )}
      {recap.last_message && (
        <>
          <p className="detail-caption">Last message from Claude</p>
          <ClampedText text={recap.last_message} />
        </>
      )}
      {!hasSummary &&
        // The title is the dialog heading, so a recap with only a title still has something to show.
        !recap.title && <p className="muted">No information available for this session yet.</p>}
      <div className="session-recap-groups">
        <StatGroup label="When">
          {recap.started_at && <Stat label="Started">{formatDateTime(recap.started_at)}</Stat>}
          {recap.updated_at && <Stat label="Last updated">{formatDateTime(recap.updated_at)}</Stat>}
        </StatGroup>
        <StatGroup label="Size">
          {recap.message_count != null && <Stat label="Messages">{formatCount(recap.message_count)}</Stat>}
          {recap.avg_tokens_per_message != null && (
            <Stat label="Tokens per message">{formatCount(recap.avg_tokens_per_message)}</Stat>
          )}
          {recap.version && <Stat label="CLI version">{recap.version}</Stat>}
        </StatGroup>
        {ownCost && (
          <StatGroup label="Cost">
            {hasChildren && total != null ? (
              <>
                <Stat label="Total with children" headline>
                  {formatCost(total)}
                </Stat>
                <Stat label="This session's cost">{ownCost}</Stat>
              </>
            ) : (
              <Stat label="Cost" headline>
                {ownCost}
              </Stat>
            )}
          </StatGroup>
        )}
      </div>
      {note && <p className="detail-caption">{note}</p>}
    </div>
  );
}

function helperMeta(node: SubagentNode): string {
  return [node.model, `started ${formatTime(node.started_at)}`, node.description].filter(Boolean).join(" · ");
}

function flattenSubagents(nodes: SubagentNode[], depth: number): { node: SubagentNode; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...flattenSubagents(node.children, depth + 1)]);
}

const INDENT_REM = 1.5;

/** Subagents (nested ones indented beneath the subagent that started them) and child sessions the
 *  session started. Folded by default, so a session with many subagents keeps a short card. */
function Helpers({ response, onOpenSession }: { response: SessionResponse; onOpenSession: (id: string) => void }) {
  const { subagents, children } = response;
  const subagentCount = countSubagents(subagents);
  if (subagentCount === 0 && children.length === 0) return null;

  const counts = [
    subagentCount > 0 ? plural(subagentCount, "subagent", "subagents") : null,
    children.length > 0 ? plural(children.length, "child session", "child sessions") : null,
  ].filter(Boolean);

  return (
    <details className="detail-section" id="helpers">
      <summary>Helpers: {counts.join(", ")}</summary>
      <section aria-label="Helpers" className="helpers-section">
        <p className="detail-caption">
          Subagents and child sessions this session started. * Estimated cost; subagent costs are already inside the
          session's cost.
        </p>
        <ul className="helper-list">
          {flattenSubagents(subagents, 0).map(({ node, depth }) => (
            <li key={node.agent_id} className="helper" style={{ paddingLeft: `${depth * INDENT_REM}rem` }}>
              <div className="helper-main">
                <span>
                  <span className="helper-name">{formatText(node.agent_type)}</span>
                  <span className="compact-badge bg-badge">Subagent</span>
                </span>
                <span className="sub">{helperMeta(node)}</span>
              </div>
              <span className="helper-cost">
                <CostFigure label={formatCost(node.cost)} source="estimated" unpricedModels={node.unpriced_models} />
              </span>
            </li>
          ))}
          {children.map((child) => (
            <li key={child.session_id} className="helper">
              <div className="helper-main">
                <span>
                  <button type="button" className="hlink" onClick={() => onOpenSession(child.session_id)}>
                    {formatText(child.title)}
                  </button>
                  <span className="compact-badge bg-badge">Child session</span>
                </span>
                <span className="sub">{[child.model, `started ${formatTime(child.started_at)}`].filter(Boolean).join(" · ")}</span>
              </div>
              <span className="helper-cost">
                <CostFigure
                  label={formatCost(child.cost)}
                  source={child.cost_source}
                  unpricedModels={child.unpriced_models}
                  costStateFlagged={child.cost_state_flagged}
                />
              </span>
            </li>
          ))}
        </ul>
      </section>
    </details>
  );
}

/** `key={session_id}` at the call site resets the selected response when a different session opens. */
function Detail({ detail }: { detail: SessionDetail }) {
  const [selected, setSelected] = useState<number | null>(null);

  if (detail.turns.length === 0) {
    return <p className="muted">This session hasn't had a response from Claude yet.</p>;
  }

  const lastContext = detail.turns[detail.turns.length - 1].context;
  const attribution = detail.attribution;
  const since = detail.compactions.length > 0 ? "the last compaction" : "the start of the session";
  const breakdown = detail.breakdown;
  const selectedTurn = selected === null ? undefined : detail.turns[selected - 1];

  return (
    <>
      <div className="session-metric">
        <span className="detail-caption">Current context</span>
        <span className="session-metric-value">{formatContext(lastContext)} tokens</span>
        <span className="muted">
          {lastContext.toLocaleString()} tokens sent on the latest response, across {detail.turns.length} responses.
        </span>
      </div>

      <div>
        <p className="detail-heading">Tokens per response</p>
        <p className="detail-caption">
          Each bar is what one request sent: newly sent input plus cached tokens read and written. ▼ marks a cache
          miss (a response that wrote more cache than it read); a dashed line marks a compaction.
          {breakdown && " Hover a bar to see what filled it; click or tap it to pin the full breakdown."}
        </p>
        <TokensChart turns={detail.turns} compactions={detail.compactions} breakdown={breakdown} onSelect={setSelected} selected={selected} />
        {breakdown && selected !== null && selectedTurn && (
          <ContextBreakdownPanel
            key={selected}
            response={selected}
            context={selectedTurn.context}
            rows={responseRows(breakdown, selected - 1)}
            onDismiss={() => setSelected(null)}
          />
        )}
        {compactionCaptions(detail).map((caption) => (
          <p key={caption} className="detail-caption">
            {caption}
          </p>
        ))}
      </div>

      <details className="detail-section">
        <summary>All responses</summary>
        <div className="list-table-scroll">
          <table className="detail-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Time</th>
                <th data-align="end">New</th>
                <th data-align="end">Cache read</th>
                <th data-align="end">Cache written</th>
                <th data-align="end">Output</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {historyRows(detail.turns, detail.compactions).map((row) => (
                <tr key={row.number}>
                  <td>{row.number}</td>
                  <td>{row.time}</td>
                  <td data-align="end">{formatCount(row.new)}</td>
                  <td data-align="end">{formatCount(row.cacheRead)}</td>
                  <td data-align="end">{formatCount(row.cacheWritten)}</td>
                  <td data-align="end">{formatCount(row.output)}</td>
                  <td>{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <div>
        <p className="detail-heading">What filled the context</p>
        {attribution.by_tool.length === 0 ? (
          <p className="detail-caption">Nothing has been added since the session started or was last compacted.</p>
        ) : (
          <>
            <p className="detail-caption">
              Growth since {since}, credited to the tool whose result caused it: {attribution.floor.toLocaleString()} at the
              first response + {(attribution.current - attribution.floor).toLocaleString()} added ={" "}
              {attribution.current.toLocaleString()} now.
            </p>
            <div className="list-table-scroll">
              <table className="detail-table">
                <thead>
                  <tr>
                    <th>Tool</th>
                    <th data-align="end">Tokens</th>
                    <th data-align="end">Uses</th>
                  </tr>
                </thead>
                <tbody>
                  {attribution.by_tool.map((g) => (
                    <tr key={g.tool}>
                      <td>{formatText(g.tool)}</td>
                      <td data-align="end">{formatCount(g.tokens)}</td>
                      <td data-align="end">{formatCount(g.uses)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {attribution.largest.length > 0 && (
              <>
                <p className="detail-heading">Largest single increases</p>
                <div className="list-table-scroll">
                  <table className="detail-table">
                    <thead>
                      <tr>
                        <th>Response</th>
                        <th data-align="end">Tokens</th>
                        <th>Tool</th>
                        <th>Hint</th>
                      </tr>
                    </thead>
                    <tbody>
                      {attribution.largest.map((inc) => (
                        <tr key={inc.index}>
                          <td>{inc.index + 1}</td>
                          <td data-align="end">{formatCount(inc.tokens)}</td>
                          <td>{formatText(inc.tool)}</td>
                          <td>{formatText(inc.hint)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Copy resume command with the exact two lines it copies. The caller hides it only while the
 *  session is working (`showsResumeCommand`). */
function ResumeBlock({ sessionId, recap }: { sessionId: string; recap: SessionRecap }) {
  const resume = useCopyResume({ sessionId, folder: recap.folder, folderExists: recap.folder_exists });
  return (
    <div className="resume-block">
      <CopyResumeButton resume={resume} />
      <ResumeStatusLine resume={resume} />
      {resume.available && (
        <>
          <pre className="resume-command" aria-label="Command that Copy resume command copies">
            {resumeCommandText(recap.folder, sessionId)}
          </pre>
          <p className="detail-caption">Two lines go on the clipboard: cd first, then claude --resume.</p>
        </>
      )}
    </div>
  );
}

/** The resume area of the card: Copy resume command (or why there is none while the session is working),
 *  Continue and Read handover side by side, and the handover follow-up line with its trace. */
function ResumeAndHandover({
  data,
  canAct,
  startOpen,
  onShowIssue,
}: {
  data: SessionResponse;
  canAct: boolean;
  startOpen: boolean;
  onShowIssue: (issueId: number) => void;
}) {
  const read = useReadHandover(data.session_id, data.handover, startOpen);
  const canResume = showsResumeCommand(data);
  const [continuing, setContinuing] = useState(false);
  const origin = useSessionOrigin(data.session_id);
  const followUp = canAct ? handoverContinue(data.handover, origin?.project ?? "") : null;
  return (
    <>
      {data.recap && !canResume && (
        <p className="detail-caption">No resume command while this session is working. It shows once the turn ends.</p>
      )}
      {data.recap && canResume && <ResumeBlock sessionId={data.session_id} recap={data.recap} />}
      {(data.handover || data.handover_follow_up) && (
        <div className="resume-block">
          {data.handover && (
            <div className="resume-actions">
              {followUp && <ContinueButton onPress={() => setContinuing(true)} />}
              {read.button}
            </div>
          )}
          <ResumesChip followUp={data.handover_follow_up} />
          <HandoverIssueLine
            sessionId={data.session_id}
            handover={data.handover ?? null}
            followUp={data.handover_follow_up}
            trace={data.handover_trace}
            canAct={canAct}
            onShowIssue={onShowIssue}
          />
          {read.text}
        </div>
      )}
      {continuing && followUp && <ContinueDialog followUp={followUp} onClose={() => setContinuing(false)} />}
    </>
  );
}

/** The Add note button of the session card and the quick field it opens, tied to this session. */
function SessionNote({ sessionId, title }: { sessionId: string; title: string }) {
  const note = useSessionNote({ id: sessionId, title });
  return (
    <>
      {note.button && <div className="detail-actions">{note.button}</div>}
      {note.field}
    </>
  );
}

/** The delete flow for an All-list session. A live session is always disabled here, in case a
 *  race makes it live between load and click.
 *  `key={sessionId}` on the call site resets `confirming` when a different session's dialog opens. */
function DeleteControls({ sessionId, live, onDeleted }: { sessionId: string; live: boolean; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const deleteSession = useDeleteSession();

  if (live) {
    return <p className="detail-caption">This session is still live and can't be deleted.</p>;
  }

  if (!confirming) {
    return (
      <div className="detail-delete">
        <button type="button" className="button" onClick={() => setConfirming(true)}>
          Delete session
        </button>
        <p className="detail-caption">
          Deleting also removes its subagent transcripts. Child sessions it started are kept and listed on their own.
        </p>
      </div>
    );
  }

  return (
    <div className="detail-notice">
      <p>Delete this session transcript? This cannot be undone.</p>
      <div className="detail-actions">
        <button
          type="button"
          className="button button-danger"
          disabled={deleteSession.isPending}
          onClick={() => deleteSession.mutate(sessionId, { onSuccess: onDeleted })}
        >
          {deleteSession.isPending ? "Deleting…" : "Confirm delete"}
        </button>
        <button
          type="button"
          className="button"
          disabled={deleteSession.isPending}
          onClick={() => setConfirming(false)}
        >
          Cancel
        </button>
      </div>
      {/* A 409 here means the session went live between opening this dialog and confirming. */}
      {deleteSession.isError && <p className="detail-caption">{deleteSession.error.message}</p>}
    </div>
  );
}

/** What the flag dialog needs to know of the card's session. */
function sessionState(data: SessionResponse) {
  return { status: data.status, status_label: data.status_label };
}

/** The Flag button of the session card and its dialog. */
function SessionFlag({ data }: { data: SessionResponse }) {
  const [flagging, setFlagging] = useState(false);
  const origin = useSessionOrigin(data.session_id);
  return (
    <>
      <button
        type="button"
        className="button"
        title="Opens the flag dialog. Next, choose Fix later, Bookmark or Hand over."
        onClick={() => setFlagging(true)}
      >
        Flag
      </button>
      {flagging && (
        <FlagDialog
          source={{
            type: "session",
            sessionId: data.session_id,
            session: {
              ...sessionState(data),
              title: data.recap?.title || data.session_id,
              project: origin?.project,
              branch: origin?.branch,
            },
          }}
          onClose={() => setFlagging(false)}
        />
      )}
    </>
  );
}

/** The session detail view: a native `<dialog>` kept mounted so opening/closing never remounts
 *  it, which is what lets a Live poll update its content in place without disturbing scroll
 *  position. */
export function SessionDialog({ sessionId, onClose, onOpenSession, focusMessage = null, onShowIssues, showHandover = false }: SessionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    setLive(false);
  }, [sessionId]);

  const session = useSession(sessionId, { refetchMs: live ? LIVE_POLL_MS : undefined });
  // Deletes are local-only server-side; this hides the control on any other device (and until known).
  const isLocal = useMeta().data?.is_local === true;

  useEffect(() => {
    if (session.data) setLive(session.data.live);
  }, [session.data]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (sessionId && !dialog.open) {
      dialog.showModal();
    } else if (!sessionId && dialog.open) {
      dialog.close();
    }
  }, [sessionId]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => onClose();
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, [onClose]);

  const data = session.data;
  const heading = data?.recap?.title || sessionId || "Session";

  return (
    <dialog
      ref={dialogRef}
      className="session-dialog"
      aria-label="Session detail"
      onCancel={(event) => {
        // Escape closes the topmost dialog only: while a dialog opened from this card is up, this one stays.
        if (event.currentTarget.querySelector("dialog[open]")) event.preventDefault();
      }}
    >
      <div className="session-dialog-scroll">
        <header className="session-dialog-header">
          <div className="session-dialog-heading">
            <h2 className="session-dialog-title">{heading}</h2>
            {/* The list has no Session ID column; the card always shows it. */}
            {sessionId && heading !== sessionId && <code className="session-dialog-id">{sessionId}</code>}
          </div>
          {data?.status && (
            <div className="session-dialog-tags">
              <StatusBadge session={{ status: data.status, status_label: data.status_label ?? "", quiet_minutes: data.quiet_minutes }} />
              {(data.flag_count ?? 0) > 0 && <span className="lg-flagtag">{data.flag_count} flagged</span>}
            </div>
          )}
          {data && data.session_id === sessionId && isLocal && <SessionFlag key={data.session_id} data={data} />}
          <button type="button" className="icon-button" aria-label="Close" onClick={() => dialogRef.current?.close()}>
            <CloseIcon />
          </button>
        </header>
        <div className="session-dialog-body">
          {sessionId && (
            <>
              {session.isPending && <p className="muted">Loading…</p>}
              {session.isError && (
                <div className="detail-notice">
                  Couldn't load this session.{" "}
                  <button type="button" className="button" onClick={() => session.refetch()}>
                    Retry
                  </button>
                </div>
              )}
              {data && (
                <>
                  <ResumeAndHandover
                    key={`resume-${data.session_id}-${showHandover}`}
                    data={data}
                    canAct={isLocal}
                    startOpen={showHandover}
                    onShowIssue={(issueId) => onShowIssues?.(issueId)}
                  />
                  <SessionNote sessionId={data.session_id} title={data.recap?.title || data.session_id} />
                  {data.recap && <Recap response={data} recap={data.recap} onOpenSession={onOpenSession} />}
                  {!data.readable && <p className="detail-notice">Couldn't read this session's transcript.</p>}
                  {data.readable && data.detail && <Detail key={`detail-${data.session_id}`} detail={data.detail} />}
                  {data.readable && (
                    <MessagesSection
                      key={`messages-${data.session_id}-${focusMessage ?? ""}`}
                      sessionId={data.session_id}
                      sessionTitle={data.recap?.title || data.session_id}
                      focusIndex={focusMessage}
                      canChange={isLocal}
                      session={sessionState(data)}
                      onShowIssue={(issueId) => onShowIssues?.(issueId)}
                    />
                  )}
                  <Helpers key={`helpers-${data.session_id}`} response={data} onOpenSession={onOpenSession} />
                  {isLocal && (
                    <DeleteControls
                      key={`delete-${data.session_id}`}
                      sessionId={data.session_id}
                      live={data.live}
                      onDeleted={() => dialogRef.current?.close()}
                    />
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
