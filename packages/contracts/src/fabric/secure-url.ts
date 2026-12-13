/**
 * NO TOKEN OVER PLAIN HTTP.
 *
 * An address that receives a bearer token, a refresh token, a code or a client
 * credential — an app's `apiBase`, a connection's `resource` or base, an
 * issuer and its OAuth endpoints, a connector host — must be `https`. The one
 * exception is a loopback address for local development: `localhost`,
 * `127.0.0.1`, `[::1]` and `*.localhost`.
 *
 * Pure, dependency-free and tiny: it ships to every visitor and to the schemas.
 *
 * @module @pwfabric/contracts/fabric/secure-url
 */

/** Whether `hostname` (as `URL.hostname`, so an IPv6 literal keeps its brackets) is this machine: `localhost`, `*.localhost`, `127.0.0.1`, `::1`. */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '')
  return h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '[::1]' || h === '::1'
}

/** Whether a token may be sent to `value` (a relative one is read against `base`, the page's address):  an `https:` address, or an `http:` one on a loopback host. Anything else (another scheme, not an address) is not. */
export function isTokenSafeUrl(value: string, base?: string): boolean {
  let url: URL
  try {
    url = new URL(value, base)
  } catch {
    return false
  }
  if (url.username || url.password) return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname))
}

/** The reason `value` may not receive a token, or `undefined` when it may. `what` names the address in the message (`apiBase`, `tokenUrl`). */
export function insecureTokenUrlReason(value: string, what: string, base?: string): string | undefined {
  if (isTokenSafeUrl(value, base)) return undefined
  return `${what} must be an https address (http only for localhost, 127.0.0.1, [::1] or *.localhost): "${value.slice(0, 80)}" would carry a token in the clear`
}
