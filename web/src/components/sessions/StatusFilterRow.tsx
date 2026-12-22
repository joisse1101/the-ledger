import type { StatusCounts } from "../../api/types";
import { STATUS_LABELS, type StatusFilter } from "../../lib/sessionFilters";
import { ButtonSelector } from "../ButtonSelector";
import styles from "./StatusFilterRow.module.css";

const STATUS_VALUES = Object.keys(STATUS_LABELS) as StatusFilter[];

export interface StatusFilterRowProps {
  value: StatusFilter;
  onChange: (status: StatusFilter) => void;
  /** Sessions per option, ignoring the Status choice. Absent while the list loads: no numbers are shown. */
  counts?: StatusCounts;
}

/** The one Status row of All sessions, the Timeline and the Progress report. It sits beside the Filters
 *  button, outside the panel, so it stays visible while the panel is closed. */
export function StatusFilterRow({ value, onChange, counts }: StatusFilterRowProps) {
  const options = STATUS_VALUES.map((status) => ({
    value: status,
    label: counts ? (
      <>
        {STATUS_LABELS[status]} <span className="lgcount">{counts[status]}</span>
      </>
    ) : (
      STATUS_LABELS[status]
    ),
  }));
  return (
    <div className={styles.row}>
      <span className="fl-label" aria-hidden="true">
        Status
      </span>
      <ButtonSelector label="Status" hideLabel options={options} value={value} onChange={onChange} />
    </div>
  );
}
