# Frontend: shared components

This page explains the components and helpers shared across pages: the responsive list, `ButtonSelector`, `ConfirmDialog` and the formatting functions. Read it before changing them.

> Requirements live in `openspec/specs/responsive-layout/spec.md`. This page describes how the code meets them, not what it must do.

## Responsive list (`web/src/components/list/`)

`ResponsiveList` picks `ListTable` (medium and wide) or `ListCards` (narrow) by viewport. Only one is ever mounted, and both take the same `columns`, `rows`, `rowId` and `onSelect`, so switching layouts never changes what is shown or its order.

A `ListColumn` carries these settings:

- `priority`, the table setting: `"high"` is shown at medium and up, `"low"` only at wide.
- `cardPriority`, set independently for the narrow card layout: `"primary"`, `"secondary"` or `"hidden"`. It defaults from `priority` when omitted.
- `weight`, optional (default 1), the column's relative width in `ListTable`. The table uses `table-layout: fixed` with a `<colgroup>`; each visible column gets its weight divided by the sum of the visible weights, as a percentage, so hiding low-priority columns at medium width re-shares the space. Long text overflows with an ellipsis (full text in the cell's `title`) and the table never scrolls sideways. A header also ellipsizes, but its sort arrow always stays visible; give a column with a long header enough weight to show it whole.
- `sortKey`, optional, which makes `ListTable`'s header clickable and sortable.

`ResponsiveList` also takes an optional `selectColumn`, the key of the column whose table cell holds the row's select button. It defaults to the first visible column, also when that column is hidden at the current width, and `ListCards` ignores it.

Cards have no headers, so on narrow screens `AllList` offers a "Sort by" `<select>` instead.

## `ButtonSelector`

Files: `web/src/components/ButtonSelector.tsx` and its `.module.css`.

`ButtonSelector` is a controlled row of toggle buttons (`value`/`onChange`, generic over string or number values). It is single-select by default, as a radio group with `onChange(value)`. With `multiple` it uses toggle buttons, and `value` and `onChange` are arrays. It has no form binding, because this app has no forms.

### Narrow screens

On a phone the options wrap onto extra rows as separate rounded buttons; on wider screens one row scrolls sideways inside its own box if it must. `web/src/hooks/useCanSideScroll.ts` fades whichever edge has more to reveal, using a CSS mask on the scroller driven by `data-fade-start` and `data-fade-end`.

### Look

The look is the ui-library's `.btn.btn-option`: joined segments with only the outer corners rounded, via `--radius-md` in `tokens.css`, at the app's `--tap` height. The scroller's padding and matching negative margin (`--glow-room`, no fixed `width`) exist so its clipping does not cut off the focus ring and hover glow.

### Tests

`test-setup.ts` stubs `ResizeObserver` since jsdom lacks it.

## `ConfirmDialog`

Files: `web/src/components/ConfirmDialog.tsx` and its `.module.css`.

`ConfirmDialog` is a small generic confirmation modal on a native `<dialog>`. It is kept mounted and synced to `open` (`showModal()`/`close()`), like `SessionDialog` but not full-screen on narrow viewports. The `sheet` prop draws it as a bottom sheet, pinned to the bottom edge at full width, instead of a centred card. Sessions' inline `DeleteControls` still confirms inline. The flag and Continue dialogs are built on it. When a dialog closes or is removed, focus goes back to what had it before.

Its props are:

- `open`
- `title`, text or elements
- `children`
- `confirmLabel`. Null draws no confirm button
- `pending`
- `error`
- `onConfirm`
- `onCancel`
- `confirmTone` and `confirmDisabled`, optional
- `cancelLabel`, optional. Null draws no dismiss button; Esc and the backdrop still call `onCancel`
- `cancelTip` and `confirmTip`, optional: tooltips (`HintTip`) on the two buttons, drawn above the button row and no wider than it, so the dialog never cuts them off
- `extraActions`, optional: more buttons, between the dismiss and the confirm button
- `className`, optional: an extra class, for a wider dialog
- `drawn`, optional: the look of the flag and Continue dialogs' design (quiet dismiss button, their title, border and fields, a solid grey off button, the reason at the left)
- `step`, optional: names the step of a dialog with several. When it changes, the focus moves to the element marked `data-step-focus`, else to the title, unless a field is being typed in or the dialog is `pending`
- `confirmTipHidden`, optional: keeps the action's tooltip off the screen, where it would cover a message
- `actionsNote`, optional: a short reason shown beside the buttons, which also describes the action button (`aria-describedby`)

While `pending`, both buttons are disabled and Esc and backdrop clicks are ignored. Otherwise all three call `onCancel`.

The buttons are ordered Cancel, then the action, and the `<dialog>` carries `aria-modal="true"`. When `error` is set and the action is not `pending`, the action button reads "Retry" instead of `confirmLabel` and calls `onConfirm` again.

`test-setup.ts` stubs `showModal` and `close` where jsdom lacks them. Tests therefore cannot check native behavior such as focus trapping, and that is verified by hand.

## Formatting helpers

`web/src/lib/format.ts` holds display formatting for API values:

- `formatTime`
- `formatDateTime`
- `formatCost`
- `formatContext`
- `formatText`
- `formatCount`

Every one renders `"--"` for a missing value.

`web/src/lib/tokens.ts` holds `humanizeTokens` and `formatGrowth`. They are a deliberate port of `api/app/domain/context/formatting.py`'s `humanise_tokens` and `format_growth`, so the two languages agree on what a context figure reads as. The API already sends a ready-made `label` string for the Live list from the Python formatter directly. These functions are for the raw numbers the API sends elsewhere: the All list's Context column and the detail view's "Current context" figure.
