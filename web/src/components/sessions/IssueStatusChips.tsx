import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import type { FollowUp } from "../../api/types";
import { FOLLOW_UP_STATUS_CHIPS, FOLLOW_UP_STATUS_LABELS, withStatus, type FollowUpStatusChip } from "../../lib/issues";
import { ButtonSelector } from "../ButtonSelector";
import rowStyles from "./StatusFilterRow.module.css";

const PARAM = "issue_status";

/** The chip chosen on the Issues view, kept in `?issue_status=` (All is the default and leaves no
 *  parameter) so a reload or a shared link restores it. Other parameters are left alone. */
export function useIssueStatusChip(): [FollowUpStatusChip, (next: FollowUpStatusChip) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get(PARAM);
  const chip = FOLLOW_UP_STATUS_CHIPS.find((value) => value === raw) ?? "all";
  const setChip = useCallback(
    (next: FollowUpStatusChip) =>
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

/** The status chips of the Issues view, each with how many of `followUps` it holds. All counts every
 *  follow-up, Done ones too. */
export function IssueStatusChips({
  followUps,
  value,
  onChange,
  className,
}: {
  followUps: FollowUp[];
  value: FollowUpStatusChip;
  onChange: (next: FollowUpStatusChip) => void;
  className?: string;
}) {
  const options = FOLLOW_UP_STATUS_CHIPS.map((chip) => ({
    value: chip,
    label: (
      <>
        {chip === "all" ? "All" : FOLLOW_UP_STATUS_LABELS[chip]} <span className="lgcount">{withStatus(followUps, chip).length}</span>
      </>
    ),
  }));
  return (
    <div className={[rowStyles.row, className].filter(Boolean).join(" ")}>
      <span className="fl-label" aria-hidden="true">
        Status
      </span>
      <ButtonSelector label="Follow-up status" hideLabel options={options} value={value} onChange={onChange} />
    </div>
  );
}
