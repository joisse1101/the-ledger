import type { MenuBridge } from '../shared/types'
import { describeInstanceLine } from './instanceLine.js'
import { afkTitle } from './view.js'

const STATUS_MS = 3000

const required = <T extends Element>(parent: ParentNode, selector: string): T => {
  const node = parent.querySelector<T>(selector)
  if (!node) throw new Error(`menu page is missing ${selector}`)
  return node
}

/**
 * Wires the More menu page to the preload bridge: the AFK switch, the opacity stepper, Open the
 * Ledger (whose hover shows the projects tooltip) and the joke usage window. The page reports its
 * own height so the window is exactly as tall as the items showing, which depends on whether the
 * chime hook is installed and on the status row. The last line says which copy this is.
 */
export function mountMenu(doc: Document, bridge: MenuBridge): void {
  const menu = required<HTMLElement>(doc, '.menu')
  const afk = required<HTMLButtonElement>(doc, '#afk')
  const percent = required<HTMLElement>(doc, '#opacity-pct')
  const status = required<HTMLElement>(doc, '#status')
  let afkOn = false
  let statusTimer: ReturnType<typeof setTimeout> | undefined

  const reportHeight = () => bridge.setHeight(Math.ceil(menu.offsetHeight))

  // The AFK item is hidden unless the chime hook is installed; the main process reads the flag file
  // on each poll, so the dot follows the file (and shows off once it expires).
  bridge.onAfk((next) => {
    afkOn = next.on
    afk.hidden = !next.installed
    afk.setAttribute('aria-checked', String(next.on))
    afk.title = afkTitle(next)
    reportHeight()
  })
  afk.addEventListener('click', async () => {
    if (await bridge.setAfk(!afkOn)) return
    status.textContent = "Couldn't change AFK"
    reportHeight()
    clearTimeout(statusTimer)
    statusTimer = setTimeout(() => {
      status.textContent = ''
      reportHeight()
    }, STATUS_MS)
  })

  // The version line is read-only text: no listener, no tabindex. Main pushes it when the menu opens
  // and again once the backend has answered; its text sets the row's content, so the height is reported again.
  const line = required<HTMLElement>(doc, '#instance')
  const lineKind = required<HTMLElement>(doc, '#instance-kind')
  const lineVersion = required<HTMLElement>(doc, '#instance-version')
  bridge.onInstance((instance) => {
    const words = describeInstanceLine(instance)
    line.dataset.state = words.state
    line.title = words.tooltip
    lineKind.textContent = words.kind
    lineVersion.textContent = words.version
    reportHeight()
  })

  // The main process owns the value: a press asks it to step, and the new value comes back.
  bridge.onOpacity((opacity) => {
    percent.textContent = `${Math.round(opacity * 100)}%`
  })
  required<HTMLElement>(doc, '#more-transparent').addEventListener('click', () => bridge.stepOpacity(-1))
  required<HTMLElement>(doc, '#less-transparent').addEventListener('click', () => bridge.stepOpacity(1))

  const ledger = required<HTMLElement>(doc, '#ledger')
  ledger.addEventListener('mouseenter', () => bridge.ledgerHover(true))
  ledger.addEventListener('mouseleave', () => bridge.ledgerHover(false))
  ledger.addEventListener('click', () => bridge.openLedger())
  required<HTMLElement>(doc, '#working').addEventListener('click', () => bridge.openUsage())

  reportHeight()
}
