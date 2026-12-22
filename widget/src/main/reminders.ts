import type { DueReminder, SnoozeUntil } from '../shared/types'

export const REMINDERS_POLL_MS = 30_000
export const NOTIFICATION_TITLE = 'Reminder · The Ledger'
/** The notification's buttons, in the order Electron reports them by `actionIndex`. */
export const NOTIFICATION_ACTIONS = [{ type: 'button', text: 'Done' }, { type: 'button', text: 'Snooze 1 hour' }] as const
const DONE_INDEX = 0
const SNOOZE_INDEX = 1

/** The part of Electron's `Notification` the widget uses, so tests stub it. */
export interface ReminderNotification {
  show(): void
  close(): void
  on(event: 'click', listener: () => void): unknown
  on(event: 'action', listener: (details: { actionIndex: number }) => void): unknown
}

export type NotificationFactory = (options: {
  title: string
  body: string
  actions: ReadonlyArray<{ type: 'button'; text: string }>
}) => ReminderNotification

export interface ReminderHandlers {
  done(id: number): void
  snooze(id: number, until: SnoozeUntil): void
  /** The notification body was clicked: bring the widget forward, where Done and Snooze live. */
  focus(): void
}

/**
 * Raises one notification per due reminder. The ids it has notified are kept in memory only, so the
 * same due reminder never notifies twice while it stays due and a restart may notify again. A
 * notification whose reminder has left the due list (done, snoozed, or answered elsewhere) is closed.
 * A failed read is not passed here at all, so a backend blip never closes or repeats a notification.
 */
export class ReminderNotifier {
  private readonly shown = new Map<number, ReminderNotification>()

  constructor(
    private readonly create: NotificationFactory,
    private readonly handlers: ReminderHandlers,
  ) {}

  onDue(reminders: DueReminder[]): void {
    const dueIds = new Set(reminders.map((reminder) => reminder.id))
    for (const [id, notification] of this.shown) {
      if (dueIds.has(id)) continue
      notification.close()
      // Forgotten once it leaves the list, so a snoozed reminder that falls due again notifies again.
      this.shown.delete(id)
    }
    for (const reminder of reminders) {
      if (!this.shown.has(reminder.id)) this.notify(reminder)
    }
  }

  private notify(reminder: DueReminder): void {
    const notification = this.create({
      title: NOTIFICATION_TITLE,
      body: reminder.text,
      actions: NOTIFICATION_ACTIONS,
    })
    // Kept while the reminder stays due, even after the notification closes, so it never repeats.
    this.shown.set(reminder.id, notification)
    notification.on('click', () => this.handlers.focus())
    notification.on('action', ({ actionIndex }) => {
      if (actionIndex === DONE_INDEX) this.handlers.done(reminder.id)
      else if (actionIndex === SNOOZE_INDEX) this.handlers.snooze(reminder.id, 'hour')
    })
    notification.show()
  }
}
