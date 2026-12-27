/** Each platform gets its own icons: Material Symbols on Android, Ionicons on iOS. */
import mFlag from '@material-symbols/svg-400/rounded/flag-fill.svg?raw'
import mKeyboard from '@material-symbols/svg-400/rounded/keyboard.svg?raw'
import { flag, textOutline } from 'ionicons/icons'
import { platform } from './platform'

const SETS = { keyboard: [mKeyboard, textOutline], flag: [mFlag, flag] } satisfies Record<string, [material: string, ios: string]>

export function icon(name: keyof typeof SETS): SVGElement {
  const template = document.createElement('template')
  // Bundled files, never user data. Ionicons exports its files as data URLs.
  template.innerHTML = SETS[name][platform === 'ios' ? 1 : 0].replace(/^data:[^,]*,/, '')
  const svg = template.content.querySelector('svg')!
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  return svg
}
