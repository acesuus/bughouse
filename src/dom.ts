type Child = Node | string | null | undefined | false
type Props = Record<string, unknown>

/** Creates an element. Text always goes in as text nodes, so other players' names are never parsed as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value === null || value === undefined) continue
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value as EventListener)
    else el.setAttribute(key, value === true ? '' : String(value))
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false))
  return el
}

export function openDialog(kind: 'alert' | 'sheet', title: string, body: string, actions: HTMLElement[], content: Node[] = []): Promise<string> {
  return new Promise((resolve) => {
    const dialog = h(
      'dialog',
      { class: kind, 'aria-labelledby': 'dialog-title' },
      h('form', { method: 'dialog' }, h('h2', { id: 'dialog-title' }, title), body && h('p', {}, body), ...content, h('div', { class: 'dialog-actions' }, ...actions)),
    )
    dialog.addEventListener('click', (event) => {
      // Tapping outside dismisses a sheet but not an alert, on both platforms.
      if (kind === 'sheet' && event.target === dialog) dialog.close('')
    })
    dialog.addEventListener('close', () => {
      dialog.remove()
      resolve(dialog.returnValue)
    })
    document.body.append(dialog)
    dialog.showModal()
  })
}

/** Asks for confirmation. Cancel comes first, so it also gets the initial focus. */
export async function confirmDanger(title: string, body: string, confirm: string, cancel: string): Promise<boolean> {
  const answer = await openDialog('alert', title, body, [
    h('button', { value: '', class: 'text-button' }, cancel),
    h('button', { value: 'yes', class: 'text-button danger' }, confirm),
  ])
  return answer === 'yes'
}

let hideToast = 0

/** A short message at the bottom. */
export function toast(text: string) {
  const host = document.querySelector('#toast')!
  clearTimeout(hideToast)
  host.replaceChildren(h('p', { class: 'toast' }, text))
  hideToast = window.setTimeout(() => host.replaceChildren(), 4000)
}
