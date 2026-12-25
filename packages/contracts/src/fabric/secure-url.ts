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
export * from './css-text.js'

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

// ============================================================
// UNDER A BASE PATH
// ============================================================

/** How often a path may be encoded over: more is nobody's id. */
const MAX_DECODINGS = 5

/** `.` or `..` as a server may read a segment: white space and control characters around it, and path parameters (`;a=b`), dropped. */
// eslint-disable-next-line no-control-regex
const DOT_SEGMENT = /^[\s\x00-\x1f\x7f]*\.\.?[\s\x00-\x1f\x7f]*(?:;|$)/

/**
 * Whether a server or proxy that decodes `path`, once or more, could read a `.`
 * or `..` segment in it: `..%2fx`, `..%5cx`, `%2e%2e%252fx`, `..;a=b/x`,
 * `..%20/x`. A `%` that starts no escape is text (`100%25` is the id `100%`).
 */
function hidesDotSegment(path: string): boolean {
  let read = path
  for (let decoded = 0; decoded <= MAX_DECODINGS; decoded++) {
    if (read.split(/[\\/]/).some((segment) => DOT_SEGMENT.test(segment))) return true
    const next = read.replace(/%[0-7][0-9a-f]/gi, (escape) => String.fromCharCode(parseInt(escape.slice(1), 16)))
    if (next === read) return false
    read = next
  }
  return true
}

/**
 * Whether `pathname` (as `URL.pathname`) is `basePath` or under it, for whoever
 * reads it: the check of where a token may go. A `URL` resolves `..` and `%2e%2e`
 * but keeps `/base/..%2fother`, which a server that decodes `%2f` reads outside
 * the base. An encoded slash in an id or a file path (`/base/items/a%2fb`) passes.
 */
export function isUnderBasePath(pathname: string, basePath: string): boolean {
  const base = basePath.replace(/\/+$/, '')
  return (pathname === base || pathname.startsWith(`${base}/`)) && !hidesDotSegment(pathname.slice(base.length))
}

// ============================================================
// BOUND VALUES IN AN ADDRESS
// ============================================================

/**
 * Whether a value bound into ONE PATH SEGMENT of an address template is safe:
 * no `/`, `\`, `?`, `#`, `%` (a second decoding could make a slash), whitespace
 * or control character, and not `.` or `..`. Nothing is decoded first, so
 * `a\/b` (a slash behind a backslash), `%2f` and `..` are all refused. Ids,
 * e-mail addresses and ISO timestamps (`2026-12-10T09:00:00Z`) pass.
 */
export function isSafeBoundSegment(value: string): boolean {
  // eslint-disable-next-line no-control-regex
  return value !== '' && value !== '.' && value !== '..' && !/[\\/?#%\s\x00-\x1f\x7f]/.test(value)
}

/** The property names that hold an address in a JSON body (`url`, `path`, `uri`, `href`, `endpoint`, `address`). */
export const ADDRESS_KEY = /^(url|path|uri|href|endpoint|address)$/i

/**
 * A template that is only a placeholder at its start (`{x}`, `{x}/more`) takes its
 * WHOLE address (host and path) from a bound value, which the declaration may not
 * do: it starts with a fixed path or `https://` address. The reason, or `undefined`.
 */
export function wholeAddressProblem(template: string, what: string): string | undefined {
  return /^\s*\{\w+\}/.test(template) ? `${what} ("${template.slice(0, 40)}") takes its whole address from a bound value; start it with a fixed path or an https:// address` : undefined
}

// ============================================================
// CSS VALUES AT THE STYLESHEET SINK
// ============================================================

/**
 * Whether `value` may be put after `--name:` in a stylesheet. Refused: `;`, `{`, `}`, `<`, `>`, `@`,
 * a backslash, `/*`, `url(`, `expression(`, `image-set(`, control characters, and a quote other than
 * the one around a plain font name (`"Plus Jakarta Sans"`). Colours, lengths, shadows, `var()`
 * and font stacks pass. Used where a token reaches a `<style>`, whoever wrote the value.
 */
export function isSafeCssValue(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 600) return false
  // eslint-disable-next-line no-control-regex
  if (/[;{}<>@\\\u0000-\u001f\u007f]/.test(value)) return false
  if (/\/\*|\*\/|url\s*\(|expression\s*\(|image-set\s*\(|-moz-binding|behavior\s*:/i.test(value)) return false
  return !/["']/.test(value.replace(/"[A-Za-z0-9 _-]{1,40}"/g, ''))
}

/** A CSS custom-property name as the cascade emits it (`--pw-color-primary`). */
export function isSafeCssVarName(name: string): boolean {
  return /^--[A-Za-z0-9_-]{1,80}$/.test(name)
}
