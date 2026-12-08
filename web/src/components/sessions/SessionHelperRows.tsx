import type { ReactNode } from "react";
import { useChildSessionsCost, useSessionHelpers } from "../../api/queries";
import type { SubagentNode, TranscriptItem } from "../../api/types";
import { formatCost, formatText, formatTime } from "../../lib/format";
import { CostFigure } from "../CostFigure";
import { ChevronIcon } from "../icons";
import type { ListColumn } from "../list/types";

const INDENT_REM = 1.5;

export function helperCountSummary(session: Pick<TranscriptItem, "subagent_count" | "child_count">): string {
  const parts: string[] = [];
  if (session.subagent_count > 0) {
    parts.push(`${session.subagent_count} ${session.subagent_count === 1 ? "subagent" : "subagents"}`);
  }
  if (session.child_count > 0) {
    parts.push(`${session.child_count} ${session.child_count === 1 ? "child session" : "child sessions"}`);
  }
  return parts.join(" · ");
}

export function hasHelpers(session: Pick<TranscriptItem, "subagent_count" | "child_count">): boolean {
  return session.subagent_count > 0 || session.child_count > 0;
}

export interface ExpandToggleProps {
  label: string;
  open: boolean;
  onToggle: () => void;
}

/** The chevron that folds a session's helpers. A sibling of the row's select button, so it never selects the row. */
export function ExpandToggle({ label, open, onToggle }: ExpandToggleProps) {
  return (
    <button
      type="button"
      className="expander"
      aria-expanded={open}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <ChevronIcon />
    </button>
  );
}

/** Keeps a row's title lined up with its siblings that have a toggle. */
export function ExpanderSpacer() {
  return <span className="expander-spacer" />;
}

/** One `<tr>` of the table: `cells` are placed by column key, so they stay under the right heading at any width. */
function HelperTableRow({
  columns,
  className,
  cells,
}: {
  columns: ListColumn<TranscriptItem>[];
  className: string;
  cells: Partial<Record<string, ReactNode>>;
}) {
  return (
    <tr className={className}>
      {columns.map((column) => (
        <td key={column.key} data-align={column.align ?? "start"}>
          {cells[column.key] ?? null}
        </td>
      ))}
    </tr>
  );
}

function MessageRow({ columns, children }: { columns: ListColumn<TranscriptItem>[]; children: ReactNode }) {
  return (
    <tr className="helper-row">
      <td colSpan={columns.length}>{children}</td>
    </tr>
  );
}

function flattenSubagents(nodes: SubagentNode[], depth: number): { node: SubagentNode; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...flattenSubagents(node.children, depth + 1)]);
}

function SubagentRow({ columns, node, depth }: { columns: ListColumn<TranscriptItem>[]; node: SubagentNode; depth: number }) {
  return (
    <HelperTableRow
      columns={columns}
      className="helper-row"
      cells={{
        title: (
          <div className="helper-title" style={{ paddingLeft: `${depth * INDENT_REM}rem` }}>
            <ExpanderSpacer />
            <div className="title-text">
              <span>
                <span className="helper-name">{formatText(node.agent_type)}</span>
                <span className="compact-badge bg-badge">Subagent</span>
              </span>
              {node.description && <span className="sub">{node.description}</span>}
            </div>
          </div>
        ),
        updated_at: `Started ${formatTime(node.started_at)}`,
        // A subagent has no cost-state line of its own, so its cost is always an estimate.
        cost: <CostFigure label={formatCost(node.cost)} source="estimated" unpricedModels={node.unpriced_models} />,
        model: formatText(node.model),
      }}
    />
  );
}

interface ChildRowProps {
  columns: ListColumn<TranscriptItem>[];
  child: TranscriptItem;
  depth: number;
  openIds: Set<string>;
  onToggle: (sessionId: string) => void;
  onSelect: (session: TranscriptItem) => void;
}

function ChildRows({ columns, child, depth, openIds, onToggle, onSelect }: ChildRowProps) {
  const open = openIds.has(child.session_id);
  return (
    <>
      <HelperTableRow
        columns={columns}
        className="helper-row"
        cells={{
          title: (
            <div className="helper-title" style={{ paddingLeft: `${depth * INDENT_REM}rem` }}>
              {hasHelpers(child) ? (
                <ExpandToggle
                  label={`Helpers of ${child.title}`}
                  open={open}
                  onToggle={() => onToggle(child.session_id)}
                />
              ) : (
                <ExpanderSpacer />
              )}
              <div className="title-text">
                <span>
                  <button type="button" className="hlink" onClick={() => onSelect(child)}>
                    {formatText(child.title)}
                  </button>
                  <span className="compact-badge bg-badge">Child session</span>
                </span>
                <span className="sub">Started with claude -p</span>
              </div>
            </div>
          ),
          updated_at: `Started ${formatTime(child.started_at)}`,
          cost: (
            <CostFigure
              label={formatCost(child.cost)}
              source={child.cost_source}
              unpricedModels={child.unpriced_models}
              costStateFlagged={child.cost_state_flagged}
            />
          ),
          model: formatText(child.model),
        }}
      />
      {open && (
        <HelperRows
          columns={columns}
          session={child}
          depth={depth + 1}
          openIds={openIds}
          onToggle={onToggle}
          onSelect={onSelect}
        />
      )}
    </>
  );
}

function TotalRow({ columns, session }: { columns: ListColumn<TranscriptItem>[]; session: TranscriptItem }) {
  const childrenCost = useChildSessionsCost(session.session_id, { enabled: true });
  const total = childrenCost.data === undefined ? null : session.cost + childrenCost.data;
  const own = formatCost(session.cost);
  const subagents = `${session.subagent_count} ${session.subagent_count === 1 ? "subagent" : "subagents"}`;
  return (
    <HelperTableRow
      columns={columns}
      className="total-row"
      cells={{
        title: (
          <div className="helper-title">
            <ExpanderSpacer />
            <div className="title-text">
              <span>Total with children</span>
              <span className="sub">
                {`This session ${own}${session.subagent_count > 0 ? ` (includes its ${subagents})` : ""} + child sessions ${
                  childrenCost.data === undefined ? "--" : formatCost(childrenCost.data)
                }`}
              </span>
            </div>
          </div>
        ),
        cost: total === null ? "--" : <CostFigure label={formatCost(total)} source={session.cost_source} unpricedModels={session.unpriced_models} costStateFlagged={session.cost_state_flagged} />,
      }}
    />
  );
}

export interface HelperRowsProps {
  columns: ListColumn<TranscriptItem>[];
  session: TranscriptItem;
  depth: number;
  openIds: Set<string>;
  onToggle: (sessionId: string) => void;
  onSelect: (session: TranscriptItem) => void;
}

/** The rows an expanded session adds to the table: its subagents (nested ones always shown beneath
 *  the subagent that started them), then its child sessions, each of which folds on its own. The
 *  "Total with children" row closes the top level, and only when there are child sessions. */
export function HelperRows({ columns, session, depth, openIds, onToggle, onSelect }: HelperRowsProps) {
  const helpers = useSessionHelpers(session.session_id);

  if (helpers.isPending) return <MessageRow columns={columns}>Loading helpers…</MessageRow>;
  if (helpers.isError) return <MessageRow columns={columns}>Couldn't load this session's helpers.</MessageRow>;

  const { subagents, children } = helpers.data;
  return (
    <>
      {flattenSubagents(subagents, depth).map(({ node, depth: nodeDepth }) => (
        <SubagentRow key={node.agent_id} columns={columns} node={node} depth={nodeDepth} />
      ))}
      {children.map((child) => (
        <ChildRows
          key={child.session_id}
          columns={columns}
          child={child}
          depth={depth}
          openIds={openIds}
          onToggle={onToggle}
          onSelect={onSelect}
        />
      ))}
      {depth === 0 && children.length > 0 && <TotalRow columns={columns} session={session} />}
    </>
  );
}
