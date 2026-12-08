import type { ReactNode } from "react";

/** Wide tables show every column; medium tables show only "high" priority ones. */
export type ColumnPriority = "high" | "low";

/** Where a column appears on a narrow-screen card. Defaults from `priority` when omitted:
 *  "high" -> "primary" (shown as one of the card's headline fields), "low" -> "secondary"
 *  (shown as a small labelled chip). "hidden" drops it from the card entirely - it is still
 *  reachable by opening the item's detail view. */
export type CardPriority = "primary" | "secondary" | "hidden";

export interface ListColumn<T> {
  key: string;
  header: string;
  priority: ColumnPriority;
  /** Relative width in the table renderer (default 1): each visible column gets its weight's
   *  share of the table, so short columns (numbers, badges) take less than long text ones. */
  weight?: number;
  cardPriority?: CardPriority;
  align?: "start" | "end";
  /** Present and truthy enables a clickable, sortable header for this column. */
  sortKey?: string;
  render: (row: T) => ReactNode;
  /** The card's version of `render`. A card is one button, so a cell that is a link or a button of
   *  its own in the table must be plain content here. */
  renderCard?: (row: T) => ReactNode;
}

export interface ResponsiveListSort {
  field: string;
  dir: "asc" | "desc";
  onChange: (field: string) => void;
}

export interface ResponsiveListProps<T> {
  columns: ListColumn<T>[];
  rows: T[];
  rowId: (row: T) => string;
  onSelect: (row: T) => void;
  emptyMessage: ReactNode;
  ariaLabel: string;
  sort?: ResponsiveListSort;
  /** Extra class on a row/card, e.g. to accent a live session. */
  rowClassName?: (row: T) => string | undefined;
  /** Rendered alongside the card's primary fields, e.g. a "Live" badge. */
  rowBadge?: (row: T) => ReactNode;
  /** Accessible name for the table row's select button, when the first cell's own text doesn't
   *  say what selecting does (e.g. "Select project X"). Table only: a card's button
   *  already names itself from all its fields, which a label here would replace. */
  rowLabel?: (row: T) => string;
  /** Key of the column whose table cell holds the row's select button. Table only. Defaults to
   *  the first visible column, also when that column is hidden at the current width. */
  selectColumn?: string;
  /** Row ids currently expanded; paired with `renderExpanded` to show inline content directly
   *  beneath that row/card. Any number of rows can be expanded at once. */
  expandedIds?: Set<string>;
  /** Content rendered inline beneath an expanded row/card, e.g. a detail panel. */
  renderExpanded?: (row: T) => ReactNode;
  /** Table only. A control shown before the select button in its cell, such as an expand toggle. It is
   *  a sibling of the select button, so a click on it does not select the row. */
  rowLeading?: (row: T) => ReactNode;
  /** Table only. A line shown under the select button, in the same cell. */
  rowCaption?: (row: T) => ReactNode;
  /** Table only. Whole `<tr>`s of the same table, shown beneath an expanded row (see `expandedIds`), so
   *  their cells line up under the row's columns. Given the visible columns, so a cell can be placed by
   *  `key` at any width. */
  renderSubRows?: (row: T, columns: ListColumn<T>[]) => ReactNode;
}

export function cardPriorityOf<T>(column: ListColumn<T>): CardPriority {
  return column.cardPriority ?? (column.priority === "high" ? "primary" : "secondary");
}
