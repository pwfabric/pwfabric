/**
 * Whether two values are the same BY VALUE: plain data compared member by
 * member (arrays in order, objects by own keys), anything else by identity.
 * A source asked again answers a new object with the same rows; a block given
 * it would be updated, or mounted again, for nothing.
 */
export function sameValue(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true
  if (depth > 64 || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const bb = b as unknown[]
    if (a.length !== bb.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], bb[i], depth + 1)) return false
    return true
  }
  const pa = Object.getPrototypeOf(a)
  if ((pa !== Object.prototype && pa !== null) || Object.getPrototypeOf(b) !== pa) return false
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false
    if (!sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth + 1)) return false
  }
  return true
}
