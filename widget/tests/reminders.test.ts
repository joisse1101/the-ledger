import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/main/api'
import {
  NOTIFICATION_ACTIONS,
  NOTIFICATION_TITLE,
  ReminderNotifier,
  type NotificationFactory,
  type ReminderHandlers,
  type ReminderNotification,
} from '../src/main/reminders'
import type { DueReminder } from '../src/shared/types'
import { json, startStub, type Stub } from './stubServer'

let stub: Stub | undefined
afterEach(async () => {
  await stub?.close()
  stub = undefined
})

const NOW = new Date('2026-12-21T12:00:00')

describe('fetchDueReminders', () => {
  it('reads the due notes from this PC backend on loopback and labels overdue ones', async () => {
    stub = await startStub((_req, res) =>
      json(res, 200, {
        notes: [
          { id: 1, text: 'Check the changelog', remind_at: '2026-12-21T08:00:00' },
          { id: 2, text: 'Old thought', remind_at: '2026-12-18T08:00:00' },
          { id: 'bad', text: 'dropped' },
        ],
      }),
    )
    const due = await createApi(stub.port).fetchDueReminders(NOW)
    expect(due).toEqual([
      { id: 1, text: 'Check the changelog', overdue: false },
      { id: 2, text: 'Old thought', overdue: true },
    ])
    expect(stub.requests[0].url).toBe('/api/notes/due')
    expect(stub.requests[0].headers.host).toBe(`127.0.0.1:${stub.port}`)
  })

  it.each([
    ['an error status', 500, { notes: [] }],
    ['a malformed body', 200, { nope: true }],
  ])('returns null on %s', async (_name, status, body) => {
    stub = await startStub((_req, res) => json(res, status, body))
    expect(await createApi(stub.port).fetchDueReminders(NOW)).toBeNull()
  })

  it('returns null when the backend cannot be reached', async () => {
    stub = await startStub((_req, res) => json(res, 200, {}))
    const port = stub.port
    await stub.close()
    stub = undefined
    expect(await createApi(port).fetchDueReminders(NOW)).toBeNull()
  })
})

describe('Done and Snooze calls', () => {
  it('POSTs Done to the loopback route with the CSRF header', async () => {
    stub = await startStub((_req, res) => json(res, 200, { note: {} }))
    expect(await createApi(stub.port).doneReminder(7)).toBe(true)
    expect(stub.requests[0].method).toBe('POST')
    expect(stub.requests[0].url).toBe('/api/notes/7/done')
    expect(stub.requests[0].headers['x-requested-with']).toBe('ledger')
    expect(stub.requests[0].headers.host).toBe(`127.0.0.1:${stub.port}`)
  })

  it('POSTs Snooze with the chosen time', async () => {
    let received = ''
    stub = await startStub((req, res) => {
      req.on('data', (chunk) => (received += chunk))
      req.on('end', () => json(res, 200, { note: {} }))
    })
    expect(await createApi(stub.port).snoozeReminder(7, 'tomorrow')).toBe(true)
    expect(stub.requests[0].url).toBe('/api/notes/7/snooze')
    expect(JSON.parse(received)).toEqual({ until: 'tomorrow' })
  })

  it('reports failure on a refusal and when the backend is down', async () => {
    stub = await startStub((_req, res) => json(res, 403, {}))
    expect(await createApi(stub.port).doneReminder(7)).toBe(false)
    const port = stub.port
    await stub.close()
    stub = undefined
    expect(await createApi(port).snoozeReminder(7, 'hour')).toBe(false)
  })
})

/** A stub Notification that records what it was given and lets a test press its buttons. */
function stubNotifications() {
  const created: Array<{
    options: Parameters<NotificationFactory>[0]
    shown: boolean
    closed: boolean
    fire: (event: 'click' | 'action', details?: { actionIndex: number }) => void
  }> = []
  const create: NotificationFactory = (options) => {
    const listeners: Record<string, (details?: { actionIndex: number }) => void> = {}
    const entry = {
      options,
      shown: false,
      closed: false,
      fire: (event: 'click' | 'action', details?: { actionIndex: number }) => listeners[event]?.(details),
    }
    created.push(entry)
    const notification: ReminderNotification = {
      show: () => void (entry.shown = true),
      close: () => void (entry.closed = true),
      on: (event: string, listener: (details?: never) => void) => {
        listeners[event] = listener as (details?: { actionIndex: number }) => void
        return notification
      },
    }
    return notification
  }
  return { created, create }
}

const due = (id: number, text = `note ${id}`): DueReminder => ({ id, text, overdue: false })

describe('ReminderNotifier', () => {
  const handlers = (): ReminderHandlers => ({ done: vi.fn(), snooze: vi.fn(), focus: vi.fn() })

  it('raises one notification with Done and Snooze for a due reminder', () => {
    const { created, create } = stubNotifications()
    new ReminderNotifier(create, handlers()).onDue([due(1, 'Check the changelog')])
    expect(created).toHaveLength(1)
    expect(created[0].shown).toBe(true)
    expect(created[0].options).toEqual({ title: NOTIFICATION_TITLE, body: 'Check the changelog', actions: NOTIFICATION_ACTIONS })
    expect(created[0].options.actions.map((a) => a.text)).toEqual(['Done', 'Snooze 1 hour'])
  })

  it('does not notify a second time while the reminder stays due', () => {
    const { created, create } = stubNotifications()
    const notifier = new ReminderNotifier(create, handlers())
    notifier.onDue([due(1)])
    notifier.onDue([due(1), due(2)])
    notifier.onDue([due(1), due(2)])
    expect(created.map((c) => c.options.body)).toEqual(['note 1', 'note 2'])
  })

  it('closes the notification once the reminder leaves the due list', () => {
    const { created, create } = stubNotifications()
    const notifier = new ReminderNotifier(create, handlers())
    notifier.onDue([due(1)])
    notifier.onDue([])
    expect(created[0].closed).toBe(true)
  })

  it('notifies again when a snoozed reminder falls due again', () => {
    const { created, create } = stubNotifications()
    const notifier = new ReminderNotifier(create, handlers())
    notifier.onDue([due(1)])
    notifier.onDue([])
    notifier.onDue([due(1)])
    expect(created).toHaveLength(2)
  })

  it('maps the Done button, the Snooze button and a click to the handlers', () => {
    const { created, create } = stubNotifications()
    const h = handlers()
    new ReminderNotifier(create, h).onDue([due(5)])
    created[0].fire('action', { actionIndex: 0 })
    created[0].fire('action', { actionIndex: 1 })
    created[0].fire('click')
    expect(h.done).toHaveBeenCalledWith(5)
    expect(h.snooze).toHaveBeenCalledWith(5, 'hour')
    expect(h.focus).toHaveBeenCalledTimes(1)
  })
})
