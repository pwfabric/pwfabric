/** The longest query `navigate_page` takes. */
export const MAX_PAGE_QUERY = 256
// A query character as a URL writes it: unreserved, percent-encoded, or a
// sub-delimiter that holds no route (`&` and `=` are the separators).
const PART = "[A-Za-z0-9\\-._~%!$'()*+,;:@]"
const QUERY = new RegExp(`^${PART}+=${PART}*(?:&${PART}+=${PART}*)*$`)

/**
 * Whether `value` is a query `navigate_page` may put after a page's address:
 * `key=value` pairs joined by `&`, every key non-empty, every `%` a valid
 * escape, at most {@link MAX_PAGE_QUERY} characters. No `#`, `/` or `?`
 * (it cannot name another page or an anchor), no space or control character,
 * nothing but ASCII (a host percent-encodes the rest).
 */
export function isPageQuery(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PAGE_QUERY || !QUERY.test(value)) return false
  try {
    decodeURIComponent(value)
    return true
  } catch {
    return false
  }
}
