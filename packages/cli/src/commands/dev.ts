/**
 * `pwf dev [dir] [--port <n>] [--host <name>] [--allow-host <name>]... [--router <mode>] [--base <path>] [--local-host | --no-host]` —
 * serves the app locally, rebuilds on every change and reloads the page. Runs
 * until interrupted.
 *
 * This is where the dev server and the local host meet (ARCHITECTURE.md:
 * `dev/` knows the host's interface only). The host is mounted under
 * `/_host` when the app declares sign-in or records, or when `--local-host`
 * asks for it; `--no-host` serves the pages alone.
 */
import { resolve } from 'node:path'
import { createDevServer, DEFAULT_HOSTNAME, DEFAULT_PORT, HOST_PREFIX, type DevServerInternals } from '../dev/server.js'
import { createLocalHost } from '../host/index.js'
import { readAuth } from '../host/definitions.js'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { allowedHostName } from './lib/host-header.js'
import { corsFlags, stringFlags, UsageError } from './lib/flags.js'
import { buildRouting, type BuildRouting } from './build.js'

/** Resolves when the process is asked to stop (Ctrl+C or a termination signal). */
export function untilInterrupted(): Promise<void> {
  return new Promise((done) => {
    const stop = (): void => {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
      done()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  })
}

export interface DevCommandOptions {
  /** What keeps the server running; default {@link untilInterrupted}. */
  readonly until?: () => Promise<void>
  /** Passed through to the server (tests turn watching off). */
  readonly internals?: DevServerInternals
}

export async function runDev(args: ParsedArgs, io: CommandIO, options: DevCommandOptions = {}): Promise<number> {
  const portFlag = args.flags['port']
  let port = DEFAULT_PORT
  if (portFlag !== undefined) {
    const n = typeof portFlag === 'string' ? Number(portFlag) : NaN
    if (!Number.isInteger(n) || n < 0 || n > 65535) {
      io.err('pwf dev: --port needs a number from 0 to 65535')
      return 2
    }
    port = n
  }
  const hostFlag = args.flags['host']
  if (hostFlag === true || hostFlag === '') {
    io.err('pwf dev: --host needs an interface name or address')
    return 2
  }
  const hostname = typeof hostFlag === 'string' ? hostFlag : DEFAULT_HOSTNAME
  let cors: string[]
  let routing: BuildRouting
  let allowHosts: string[]
  try {
    allowHosts = stringFlags(args, 'allow-host').flatMap((v) => v.split(','))
    for (const name of allowHosts) {
      if (allowedHostName(name) === undefined) throw new UsageError(`--allow-host "${name}": give a bare host name or address (no port, path or wildcard)`)
    }
    allowHosts = allowHosts.map((n) => allowedHostName(n) as string)
    cors = [...corsFlags(args)]
    routing = buildRouting(args.flags['router'], args.flags['base'])
  } catch (e) {
    if (!(e instanceof UsageError)) throw e
    io.err(`pwf dev: ${e.message}`)
    return 2
  }

  // A switch followed by the folder (`pwf dev --no-host ./app`) is read by the
  // argument parser as the switch's value; take it back as the folder.
  let dirArg = args.positionals[0]
  const extra: string[] = []
  const switchOn = (name: string): boolean => {
    const v = args.flags[name]
    if (v === undefined || v === false || v === 'false') return false
    if (typeof v === 'string' && v !== 'true') {
      if (dirArg === undefined) dirArg = v
      else extra.push(v)
    }
    return true
  }
  const forceHost = switchOn('local-host')
  const noHost = switchOn('no-host')
  const debug = switchOn('debug')
  if (extra.length > 0) {
    io.err(`pwf dev: unexpected argument ${extra.map((e) => `"${e}"`).join(', ')}; pwf dev serves one folder`)
    return 2
  }
  if (forceHost && noHost) {
    io.err('pwf dev: --local-host and --no-host contradict each other; pass one')
    return 2
  }
  const root = resolve(io.cwd, dirArg ?? '.')

  // --as <role>[,<role>]: the roles dev@example.test signs in with ("member": none).
  const asFlag = args.flags['as']
  let roles: string[] | undefined
  if (asFlag !== undefined) {
    const declared = readAuth(root)?.access.roles ?? []
    const named = typeof asFlag === 'string' ? asFlag.split(',').map((r) => r.trim()).filter(Boolean) : []
    const unknown = named.filter((r) => r !== 'member' && !declared.includes(r))
    if (named.length === 0 || unknown.length > 0) {
      io.err(`pwf dev: --as ${typeof asFlag === 'string' ? asFlag : ''}: the app declares the roles ${declared.join(', ') || '(none)'} (or "member", for none)`)
      return 2
    }
    roles = named.filter((r) => r !== 'member')
  }

  // --issuer stand-in|declared: where an external-topology app signs in.
  const issuerFlag = args.flags['issuer']
  if (issuerFlag !== undefined && issuerFlag !== 'stand-in' && issuerFlag !== 'declared') {
    io.err('pwf dev: --issuer takes "stand-in" (the local issuer, default) or "declared" (the issuer auth.json names)')
    return 2
  }
  const issuer = issuerFlag as 'stand-in' | 'declared' | undefined

  // Undefined lets the server decide from the app's declarations.
  const localHost = noHost ? false : forceHost ? true : undefined
  const internals: DevServerInternals = { createHost: createLocalHost, ...options.internals }

  let server
  try {
    server = await createDevServer(
      {
        root,
        port,
        hostname,
        ...(allowHosts.length > 0 ? { allowHosts } : {}),
        log: io.out,
        ...(debug ? { debug } : {}),
        ...(localHost !== undefined ? { localHost } : {}),
        ...(roles !== undefined ? { roles } : {}),
        ...(issuer !== undefined ? { issuer } : {}),
        ...(cors.length > 0 ? { cors } : {}),
        ...(routing.router !== 'hash' ? { router: routing.router, ...(routing.base !== undefined ? { base: routing.base } : {}) } : {}),
      },
      internals
    )
  } catch (e) {
    const err = e as NodeJS.ErrnoException
    io.err(
      err.code === 'EADDRINUSE'
        ? `pwf dev: port ${port} is in use; pass --port <n> (or --port 0 for any free port)`
        : `pwf dev: ${err.message}`
    )
    return 1
  }
  const at = routing.router === 'hash' ? server.url : `${server.url}${(routing.base ?? '/').slice(1)}`
  io.out(`pwf dev: serving ${root} at ${at}`)
  if (routing.router !== 'hash') io.out(`pwf dev: router ${routing.router}, base ${routing.base ?? '/'}: one document per page and 404.html, as pwf build writes them`)
  if (cors.length > 0) io.out(`pwf dev: cross-origin requests are answered for ${cors.join(', ')} (no credentials)`)
  if (roles !== undefined) io.out(`pwf dev: dev@example.test signs in as ${roles.length > 0 ? roles.join(', ') : 'a plain member (no role)'}`)
  io.out('press Ctrl+C to stop')
  await (options.until ?? untilInterrupted)()
  await server.close()
  io.out('pwf dev: stopped')
  return 0
}

export const devCommand: Command = {
  name: 'dev',
  summary: 'Serve the app locally and reload it on every change',
  usage: `pwf dev [dir] [--port <n>] [--host <name>] [--allow-host <name>]... [--router <hash|path|auto>] [--base <path>]
               [--local-host | --no-host] [--as <role>[,<role>]] [--issuer <stand-in|declared>]
               [--cors <origin>]... [--debug]

  dir            the app folder (default: the current folder)
  --port <n>     port to listen on (default ${DEFAULT_PORT}; 0 picks a free one)
  --host <name>  interface to bind (default ${DEFAULT_HOSTNAME})
  --allow-host <name>
                 also answer requests whose Host header is this name (a bare
                 host name or address, exact, no port or wildcard; repeat or
                 comma-separate for more), for a preview reached through a
                 proxy or a name of its own. It only adds names: every other
                 Host but localhost and the interface's own is still refused
                 with 403, which keeps a page on another site from reaching
                 the dev host by DNS rebinding.
  --router <mode>
                 how the app routes, as pwf build --router (default hash)
  --base <path>  the path the app is served under, for path and auto, as
                 pwf build --base (default /; e.g. --base /docs/)
  --local-host   mount the local host for sign-in and data even when the app declares neither
  --no-host      do not mount the local host, even when the app declares sign-in or records
  --as <roles>   sign dev@example.test in with only these of the declared roles
                 (comma-separated), or as "member" with none — to try what
                 each role may do. Default: every declared role
  --issuer <mode>
                 for an app of topology "external": "stand-in" (default) signs
                 in at the local stand-in issuer; "declared" at the issuer
                 auth.json names, so the app's connections get a real token
                 (register this address as the app's SPA redirect URI). The
                 local host then accepts the issuer's door token when its
                 signature, issuer, audience and expiry check out.
  --cors <origin>
                 let pages on this origin (scheme://host[:port], exact; repeat
                 for more) read the app's files and the local host across
                 origins. Default: none. "*" and "null" are refused.
  --debug        print an engine error with its stack trace

Every address is answered as pwf run answers the same build: a page's own
document, the app's 404.html (status 404) for a page path no file answers, and
the headers its _headers declares — except caching, which is off.

The findings are those of pwf validate and pwf build, errors as errors. The page
is served whenever it can be made, also while there are errors that stop pwf
build (a missing message). When it cannot be made (a block that does not
compile, an unknown block), the terminal says the build failed and the open page
shows the errors in its place (with a console message) until the next good
build. A finding that stays is printed once, then counted ("2 findings as
before").

The local host (under ${HOST_PREFIX}) is for development only: records live in
memory and are seeded from app/content/ then app/data/ (again whenever those or
entities.json change), no password is checked, and nothing
survives a restart. The access rules of auth.json apply: dev@example.test signs in with every
declared role (or the ones --as names), any other e-mail as a plain member.

With --cors, a request whose Origin is one of the named origins gets
Access-Control-Allow-Origin with that origin (and every answer Vary: Origin);
its preflight is answered: GET and HEAD for the files, the local host's own
methods and headers under ${HOST_PREFIX}. Credentials are never allowed, so the
host's sign-in cookie does not cross origins; a page there signs in with a
token. Any other origin is answered as without --cors.`,
  run: (args, io) => runDev(args, io),
}
