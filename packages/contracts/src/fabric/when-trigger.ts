/**
 * THE `when:true` BEHAVIOUR (5.3), one rule for the validator and the runtime.
 *
 * Its actions run when an expression turns true, a change nobody may have
 * caused on purpose (a source answering, an address seed), so it is closed:
 * it may run only actions that change nothing outside the page. A `write`, a
 * `capability`, a `download`, any `auth:*` action and a `navigate` that leaves
 * the app are refused — by the validator (`WHEN_TRUE_ACTION_REFUSED`) and
 * dropped by the runtime.
 *
 * @module @pwfabric/contracts/fabric/when-trigger
 */

/** An event name as read everywhere: trimmed, lower-cased. */
export function normalizeEventName(event: unknown): string {
  return typeof event === 'string' ? event.trim().toLowerCase() : ''
}

/** Whether a behaviour's `event` is the `when:true` trigger. */
export function isWhenTrueEvent(event: unknown): boolean {
  return normalizeEventName(event) === 'when:true'
}

/** The actions a `when:true` behaviour may run. */
export const WHEN_TRUE_ACTIONS: ReadonlySet<string> = new Set([
  'setState', 'addToState', 'removeFromState', 'refresh', 'refreshAll', 'cancelWrite', 'showBlock', 'hideBlock', 'navigate', 'print', 'copy', 'share',
])

/** Whether a `when:true` behaviour may run `action`: one of WHEN_TRUE_ACTIONS, and a `navigate` only within the app (`/…`, not `//…`, or `#…`). */
export function whenTrueActionAllowed(action: unknown): boolean {
  if (action === null || typeof action !== 'object') return false
  const type = (action as { type?: unknown }).type
  if (typeof type !== 'string' || !WHEN_TRUE_ACTIONS.has(type)) return false
  if (type === 'navigate') {
    const url = (action as { url?: unknown }).url
    if (typeof url !== 'string') return false
    const u = url.trim()
    return (u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/\\')) || u.startsWith('#')
  }
  return true
}
