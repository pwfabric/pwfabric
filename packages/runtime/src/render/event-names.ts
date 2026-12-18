/**
 * Block event names (5.0): `<namespace>:<name>`, such as `block:click` or
 * `form:submit`. The 4.x dotted and bare forms (`block.click`, `click`) are
 * not translated any more; an event under such a name reaches no behavior.
 * It is said once per name on the console, so a block still written the old
 * way is found, not silently dead.
 *
 * @module @pwfabric/runtime/render/event-names
 */

const NAMESPACED = /^[^.:\s]+:[^\s]+$/

/** True for a 5.0 event name: `<namespace>:<name>`. */
export function isNamespacedEvent(type: unknown): type is `${string}:${string}` {
  return typeof type === 'string' && NAMESPACED.test(type)
}

const warned = new Set<string>()

/** Says once per name that an event was dropped for its name. */
export function warnLegacyEvent(type: unknown, blockId?: string): void {
  const name = String(type)
  if (warned.has(name)) return
  warned.add(name)
  console.warn(
    `[pwfabric] event "${name}"${blockId ? ` from block "${blockId}"` : ''} is not a 5.0 event name (<namespace>:<name>, e.g. block:click); no behavior receives it`
  )
}
