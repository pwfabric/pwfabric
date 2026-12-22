/**
 * OWN DATA ONLY: how an expression reads a value by name.
 *
 * @module @pwfabric/runtime/binding/own-property
 */

/** Names that never resolve, whatever the value holds: the way to a prototype or a constructor. */
const NEVER_READ: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

export function hasOwnData(target: object, key: string): boolean {
  if (NEVER_READ.has(key)) return false
  const d = Object.getOwnPropertyDescriptor(target, key)
  return d !== undefined && 'value' in d
}

/**
 * The value `target` holds under `key` as its OWN data property — never one
 * of its prototype (`toString`, `entries`, `map`), never a getter's result,
 * and never `__proto__`, `constructor` or `prototype`, even as own data (a
 * parsed `{"__proto__": …}`). An array's `length` and indices are its own
 * data. Every read an expression makes by name goes through here: a dot, a
 * bracket and the field of a row a helper reads (`pluck`, `map`, `find` …).
 */
export function ownProperty(target: unknown, key: string): unknown {
  if (target === null || typeof target !== 'object') return undefined
  return hasOwnData(target, key) ? (target as Record<string, unknown>)[key] : undefined
}

/**
 * A ROOT name an expression reads off a scope the engine built (the page's
 * sources, `state`, `item`): its own entry, so `{{constructor}}` or
 * `{{toString}}` finds nothing rather than a function of `Object`.
 */
export function ownName(scope: object, name: string): unknown {
  return !NEVER_READ.has(name) && Object.prototype.hasOwnProperty.call(scope, name) ? (scope as Record<string, unknown>)[name] : undefined
}
