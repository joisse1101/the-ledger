// The renderer is plain HTML/CSS plus tsc output; nothing bundles it, so copy the static files.
import { copyFileSync, mkdirSync } from 'node:fs'

mkdirSync('dist/ui/renderer', { recursive: true })
const files = [
  'index.html',
  'style.css',
  'tooltip.html',
  'tooltip.css',
  'breakWindow.html',
  'breakWindow.css',
  'usage.html',
  'usage.css',
  'menu.html',
  'menu.css',
]
for (const file of files) {
  copyFileSync(`src/renderer/${file}`, `dist/ui/renderer/${file}`)
}
