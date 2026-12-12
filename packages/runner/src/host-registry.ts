/**
 * The per-instance host registry: how a block finds the services of the app instance it is drawn in.
 *
 * A block has no handle on its instance, but it is drawn inside the instance's `target`, which carries
 * `data-pw-app="<id>"`. `hostOf(el)` walks up to it. Blocks reach it as `globalThis.__pwfabric_host_of(el)`
 * (they import nothing from the runner); each instance's entry is its own closure, never shared.
 *
 * @module @pwfabric/runner/host-registry
 */
import type { AppFilesIo } from './app-files.js'
import type { AuthBridge } from './auth.js'

export interface HostEntry {
  readonly id: string
  /** The services the environment handed to this instance (`mountApp`'s `services`). */
  readonly services: Readonly<Record<string, unknown>>
  /** This instance's app files, when the app declares files in a library. */
  readonly appFiles: AppFilesIo | null
  /** This instance's session (the broker's, for a hosted child). */
  readonly session: AuthBridge | undefined
}

export const APP_ATTR = 'data-pw-app'

const entries = new Map<string, HostEntry>()
let counter = 0

export function nextInstanceId(): string {
  counter += 1
  return `pwa${counter}`
}

/** Registers an instance; returns the function that removes it. */
export function registerHost(entry: HostEntry): () => void {
  entries.set(entry.id, entry)
  ;(globalThis as { __pwfabric_host_of?: typeof hostOf }).__pwfabric_host_of = hostOf
  return () => {
    entries.delete(entry.id)
  }
}

/** The host entry of the instance `el` is drawn in, or null. */
export function hostOf(el: Element | null | undefined): HostEntry | null {
  const id = el?.closest?.(`[${APP_ATTR}]`)?.getAttribute(APP_ATTR)
  return (id ? entries.get(id) : undefined) ?? null
}

/** Number of live instances (tests). */
export function liveInstances(): number {
  return entries.size
}
