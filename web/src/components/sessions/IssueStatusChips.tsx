import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import type { FlaggedIssue } from "../../api/types";
import { ISSUE_STATUS_CHIPS, ISSUE_STATUS_LABELS, withStatus, type IssueStatusChip } from "../../lib/issues";
import { ButtonSelector } from "../ButtonSelector";
import rowStyles from "./StatusFilterRow.module.css";

const PARAM = "issue_status";

/** The chip chosen on the Issues view, kept in `?issue_status=` (All is the default and leaves no
 *  parameter) so a reload or a shared link restores it. Other parameters are left alone. */
export function useIssueStatusChip(): [IssueStatusChip, (next: IssueStatusChip) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get(PARAM);
  const chip = ISSUE_STATUS_CHIPS.find((value) => value === raw) ?? "all";
  const setChip = useCallback(
    (next: IssueStatusChip) =>
      setParams((prev) => {
        const out = new URLSearchParams(prev);
        if (next === "all") out.delete(PARAM);
        else out.set(PARAM, next);
        return out;
      }),
    [setParams],
  );
  return [chip, setChip];
}

/** The status chips of the Issues view, each with how many of `issues` it holds. All counts every
 *  issue, resolved ones too. */
export function IssueStatusChips({
  issues,
  value,
  onChange,
  className,
}: {
  issues: FlaggedIssue[];
  value: IssueStatusChip;
  onChange: (next: IssueStatusChip) => void;
  className?: string;
}) {
  const options = ISSUE_STATUS_CHIPS.map((chip) => ({
    value: chip,
    label: (
      <>
        {chip === "all" ? "All" : ISSUE_STATUS_LABELS[chip]} <span className="lgcount">{withStatus(issues, chip).length}</span>
      </>
    ),
  }));
  return (
    <div className={[rowStyles.row, className].filter(Boolean).join(" ")}>
      <span className="fl-label" aria-hidden="true">
        Issue status
      </span>
      <ButtonSelector label="Issue status" hideLabel options={options} value={value} onChange={onChange} />
    </div>
  );
}
