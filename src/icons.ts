import arrows from '@phosphor-icons/core/assets/bold/arrows-left-right-bold.svg?raw'
import chat from '@phosphor-icons/core/assets/fill/chat-teardrop-text-fill.svg?raw'
import exportUp from '@phosphor-icons/core/assets/bold/export-bold.svg?raw'
import flag from '@phosphor-icons/core/assets/fill/flag-fill.svg?raw'
import search from '@phosphor-icons/core/assets/bold/magnifying-glass-bold.svg?raw'
import mic from '@phosphor-icons/core/assets/fill/microphone-fill.svg?raw'
import micOff from '@phosphor-icons/core/assets/fill/microphone-slash-fill.svg?raw'
import plus from '@phosphor-icons/core/assets/bold/plus-bold.svg?raw'
import robot from '@phosphor-icons/core/assets/fill/robot-fill.svg?raw'
import timer from '@phosphor-icons/core/assets/fill/timer-fill.svg?raw'
import user from '@phosphor-icons/core/assets/fill/user-fill.svg?raw'
import users from '@phosphor-icons/core/assets/fill/users-fill.svg?raw'

const ICONS = { captures: arrows, chat, share: exportUp, flag, mic, micOff, plus, robot, search, timer, user, users }

export function icon(name: keyof typeof ICONS): SVGElement {
  const template = document.createElement('template')
  // Bundled files, never user data.
  template.innerHTML = ICONS[name]
  const svg = template.content.querySelector('svg')!
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  return svg
}
