/**
 * When the More menu is open. Pure logic with its side effects injected, like RemoteTooltip: the
 * controller decides, the deps draw (see menuWindow.ts and index.ts).
 *
 * Main owns the open state and pushes it to the widget through `onChange`. The menu closes on a
 * second toggle, on collapse, when the widget is hidden, after Open the Ledger or the usage window
 * is chosen, and when focus leaves both the widget and the menu.
 */

export interface MenuDeps {
  /** Shows the menu under the widget, without taking focus. */
  show(): void
  hide(): void
  /** Whether the widget or the menu window has focus right now. */
  isFocused(): boolean
  /** The open state changed, so More can look pressed. */
  onChange(open: boolean): void
  /** Opens the dashboard. */
  openLedger(): void
  /** Opens the usage window. */
  openUsage(): void
}

export class MenuController {
  private opened = false
  private blurTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly deps: MenuDeps) {}

  get isOpen(): boolean {
    return this.opened
  }

  /** More was pressed: open the menu, or close it when it is open. */
  toggle(): void {
    if (this.opened) this.close()
    else this.open()
  }

  open(): void {
    if (this.opened) return
    this.opened = true
    this.deps.show()
    this.deps.onChange(true)
  }

  /** Collapse, hide from the tray and the other closing events all end here. */
  close(): void {
    clearTimeout(this.blurTimer)
    if (!this.opened) return
    this.opened = false
    this.deps.hide()
    this.deps.onChange(false)
  }

  /** Open the Ledger was chosen: the dashboard opens and the menu closes. */
  openLedger(): void {
    this.close()
    this.deps.openLedger()
  }

  /** "...I'm WORKING" was chosen: the usage window opens and the menu closes. */
  openUsage(): void {
    this.close()
    this.deps.openUsage()
  }

  /** The widget or the menu lost focus. One tick later the menu closes unless focus moved from one
   *  of them to the other: clicking More focuses the widget, so that check keeps the menu open and
   *  the toggle closes it as intended. */
  onBlur(): void {
    if (!this.opened) return
    clearTimeout(this.blurTimer)
    this.blurTimer = setTimeout(() => {
      if (this.opened && !this.deps.isFocused()) this.close()
    }, 0)
  }

  dispose(): void {
    clearTimeout(this.blurTimer)
  }
}
