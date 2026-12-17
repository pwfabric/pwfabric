import type { InteractionDescriptor, InteractionObject } from '@pwfabric/contracts'
import type { InteractionController, InteractionHandler } from './controller.js'
import { APP_ATTR } from '../host-registry.js'

/** Trusted first-party components only. The host separately approves each projection. */
export interface BlockPublication {
  content: InteractionObject
  actions: Array<{ descriptor: InteractionDescriptor; handler: InteractionHandler }>
  release?: () => void
}
export function bindSurface(root: HTMLElement, controller: InteractionController, allow: (id: string) => boolean) {
  const releases = new Set<() => void>()
  function publish(event: Event) {
    if (!(event.target instanceof Element) || event.target.closest('[' + APP_ATTR + ']') !== root) return
    const detail = (event as CustomEvent<BlockPublication>).detail
    const id = event.target.getAttribute('data-block-id')
    if (!id || !allow(id)) return
    const off: Array<() => void> = []
    const release = () => {
      releases.delete(release)
      for (const remove of off.splice(0)) remove()
    }
    try {
      off.push(controller.project(id, detail.content))
      for (const a of detail.actions) off.push(controller.register(a.descriptor, a.handler))
      detail.release = release
      releases.add(release)
    } catch (err) { release(); throw err }
  }
  root.addEventListener('pw:publish', publish)
  function clear() {
    for (const release of releases) release()
  }
  return { clear, close() {
    root.removeEventListener('pw:publish', publish)
    clear()
  } }
}
