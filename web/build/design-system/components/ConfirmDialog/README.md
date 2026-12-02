# ConfirmDialog

A small dialog asking the user to confirm a destructive action, with a danger-coloured confirm button and Cancel. Pass `open`, a `title`, the body as children and a `confirmLabel`. While `pending` both buttons are disabled; an `error` shows inside the dialog, which stays open. It is a native modal `<dialog>` with focus trapping; Esc, Cancel and a backdrop click all call `onCancel`, except while `pending`. The consumer supplies the body text and handlers.
