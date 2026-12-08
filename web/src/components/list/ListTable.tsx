import { Fragment } from "react";
import type { ListColumn, ResponsiveListProps } from "./types";
import { useClosingIds } from "./useClosingIds";

const DEFAULT_COLUMN_WEIGHT = 1;

/** Each column's share of the table, in percent, from its relative weight. */
export function columnWidths<T>(columns: ListColumn<T>[]): number[] {
  const weights = columns.map((column) => column.weight ?? DEFAULT_COLUMN_WEIGHT);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => (weight / total) * 100);
}

export interface ListTableProps<T> extends ResponsiveListProps<T> {
  /** Wide shows every column; medium (false) hides "low" priority ones. */
  showAllColumns: boolean;
}

/** Table renderer: sortable headers (when `sort` is given and a column has a `sortKey`), one row
 *  per item. The whole row is clickable for pointer users, but the row keeps its table semantics:
 *  keyboard and screen-reader users select it through a real button in its `selectColumn` cell (default: the first visible one). */
export function ListTable<T>({
  columns,
  rows,
  rowId,
  onSelect,
  emptyMessage,
  ariaLabel,
  sort,
  rowClassName,
  rowLabel,
  expandedIds,
  renderExpanded,
  rowLeading,
  rowCaption,
  renderSubRows,
  selectColumn,
  showAllColumns,
}: ListTableProps<T>) {
  const visible = columns.filter((column) => showAllColumns || column.priority === "high");
  const foundSelectIndex = visible.findIndex((column) => column.key === selectColumn);
  const selectIndex = foundSelectIndex === -1 ? 0 : foundSelectIndex;
  const widths = columnWidths(visible);
  const { isClosing, onClosed } = useClosingIds(expandedIds);

  if (rows.length === 0) {
    return <p className="list-empty">{emptyMessage}</p>;
  }

  return (
    <div className="list-table-box">
      <table className="list-table" aria-label={ariaLabel}>
        <colgroup>
          {visible.map((column, index) => (
            <col key={column.key} style={{ width: `${widths[index]}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {visible.map((column) => (
              <th
                key={column.key}
                scope="col"
                data-align={column.align ?? "start"}
                aria-sort={
                  column.sortKey && sort
                    ? sort.field === column.sortKey
                      ? sort.dir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                    : undefined
                }
              >
                {column.sortKey && sort ? (
                  <button type="button" className="sort-header" onClick={() => sort.onChange(column.sortKey!)}>
                    <span className="sort-label">{column.header}</span>
                    {sort.field === column.sortKey && (
                      <span className="sort-arrow" aria-hidden="true">{sort.dir === "asc" ? "▲" : "▼"}</span>
                    )}
                  </button>
                ) : (
                  column.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const id = rowId(row);
            const expanded = expandedIds?.has(id) === true;
            return (
              <Fragment key={id}>
                <tr data-row-id={id} className={rowClassName?.(row)} onClick={() => onSelect(row)}>
                  {visible.map((column, index) => {
                    const cell = column.render(row);
                    const selectButton = (
                      <button
                        type="button"
                        className="row-select"
                        aria-label={rowLabel?.(row)}
                        aria-expanded={renderExpanded ? expanded : undefined}
                        onClick={(event) => {
                          // The row's own onClick would select a second time as this bubbles.
                          event.stopPropagation();
                          onSelect(row);
                        }}
                      >
                        {cell}
                      </button>
                    );
                    const hasExtras = rowLeading !== undefined || rowCaption !== undefined;
                    return (
                    // A text cell that is cut short with an ellipsis shows its whole value on hover.
                    <td key={column.key} data-align={column.align ?? "start"} title={typeof cell === "string" ? cell : undefined}>
                      {index !== selectIndex ? (
                        cell
                      ) : hasExtras ? (
                        <div className="title-cell">
                          {rowLeading?.(row)}
                          <div className="title-text">
                            {selectButton}
                            {rowCaption?.(row)}
                          </div>
                        </div>
                      ) : (
                        selectButton
                      )}
                    </td>
                    );
                  })}
                </tr>
                {expanded && renderSubRows?.(row, visible)}
                {(expanded || isClosing(id)) && renderExpanded && (
                  <tr className="list-table-expanded-row">
                    <td colSpan={visible.length}>
                      <div
                        className="list-expand"
                        data-collapsed={!expanded}
                        onTransitionEnd={(event) => {
                          if (event.target === event.currentTarget && !expanded) onClosed(id);
                        }}
                      >
                        <div className="list-expand-inner">{renderExpanded(row)}</div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
