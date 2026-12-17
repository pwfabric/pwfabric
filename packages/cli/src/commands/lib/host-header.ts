/**
 * The Host header a local server answers to. A page on another site can make its own name
 * resolve to 127.0.0.1 (DNS rebinding) and then read the dev host's records and sign in as the
 * dev user; refusing every Host that is not this machine's (or the one asked for with `--host`)
 * closes that.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

/** The host part of a Host header (`localhost:4600`, `[::1]:4600`), lower-cased, without port; `undefined` when there is none. */
function hostPart(header: string | undefined): string | undefined {
  if (!header) return undefined
  const m = /^(\[[0-9a-f:.]+\]|[^:/@\s\\]+)(?::\d{1,5})?$/i.exec(header.trim())
  return m ? m[1]!.toLowerCase() : undefined
}

const WILDCARD = new Set(['', '0.0.0.0', '::', '[::]'])
const IP_LITERAL = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/

/** A name `--allow-host` may add: a bare host name or address, no port, path, wildcard or credentials. */
export function allowedHostName(value: string): string | undefined {
  const name = value.trim().toLowerCase()
  if (name === '' || name === 'null' || name.includes('*')) return undefined
  return /^(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9._-]*[a-z0-9])?)$/.test(name) ? name : undefined
}

/**
 * Whether a request with this Host header may be answered by a server listening on `configured`.
 * `extra` are further names the person who started the server allowed (`pwf dev --allow-host`):
 * they only add names; nothing else about the check changes.
 */
export function hostHeaderAllowed(header: string | undefined, configured: string, extra: readonly string[] = []): boolean {
  const host = hostPart(header)
  if (host === undefined) return false
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return true
  if (extra.includes(host)) return true
  const own = configured.toLowerCase()
  if (WILDCARD.has(own)) return IP_LITERAL.test(host)
  return host === own || host === `[${own}]`
}

/** Answers 403 and returns `true` when the Host is not allowed. */
export function refuseForeignHost(req: IncomingMessage, res: ServerResponse, configured: string, extra: readonly string[] = []): boolean {
  if (hostHeaderAllowed(req.headers.host, configured, extra)) return false
  res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end('forbidden host\n')
  return true
}
