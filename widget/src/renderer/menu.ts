import type { MenuBridge } from '../shared/types'
import { mountMenu } from './menuApp.js'

declare global {
  interface Window {
    menu: MenuBridge
  }
}

mountMenu(document, window.menu)
