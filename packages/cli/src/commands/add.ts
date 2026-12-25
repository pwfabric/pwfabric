/**
 * `pwf add <pack>` — install a pack build into the project cache and pin it:
 * a local `.pwpack` or folder, or a pack of the PhiWebs market by id.
 * `pwf add block <category>/<type>` — write a new block into the folder.
 * `pwf add connection <name>` — declare a connection to an outside API.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { hashPack, validatePack, type PackFolder } from '@pwfabric/pack'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { guard, stringFlag, UsageError } from './lib/flags.js'
import { cacheDir, cacheRelDir, readPackSource, resolveFrom, writePackFolder } from './lib/project.js'
import { caretRange, readIdentityFile, type IdentityJson, upsertPin, upsertRequirement, writeIdentityFile } from './lib/identity.js'
import { CommandFailure } from './lib/failure.js'
import { addBlock } from './lib/scaffold.js'
import { addConnection } from './lib/connection.js'
import { apiUrl, authUrl, readTokens, type StoreOptions } from '../phiwebs/config.js'
import type { Fetch } from '../phiwebs/oauth.js'
import { chooseVersion, downloadVersion, marketFailure, openDownloaded, packVersions, parsePackRef, type MarketOptions, type PackRef } from '../phiwebs/market.js'
import { readSession, refreshSession } from '../phiwebs/session.js'
import { ensureProjectId } from './lib/project-id.js'
import { shippedContent } from './lib/shipped-content.js'
import { URL_HELP } from './login.js'

/** The word that turns `pwf add` into `pwf add block`. A pack folder named so is given as `./block`. */
export const ADD_BLOCK = 'block'

/** `pwf add block <category>/<type>`: the block's manifest and component. */
export async function runAddBlock(args: ParsedArgs, io: CommandIO): Promise<number> {
  const spec = args.positionals[1]
  if (spec === undefined) throw new UsageError('missing <category>/<type> after "block"')
  if (args.positionals.length > 2) throw new UsageError(`unexpected argument "${args.positionals[2]}"`)
  const root = resolveFrom(io.cwd, stringFlag(args, 'dir'))
  const added = await addBlock({ root, block: spec })
  io.out(`Added block ${added.id}`)
  for (const file of added.files) io.out(`  wrote ${file}`)
  io.out('')
  io.out('Next: declare its props in manifest.json, fill in its knowledge, then')
  io.out('  pwf validate')
  return 0
}

/** The word that turns `pwf add` into `pwf add connection`. A pack folder named so is given as `./connection`. */
export const ADD_CONNECTION = 'connection'

/** `pwf add connection <name> --origin <url> --auth <kind>`: the declaration, and with --page a page source. */
export async function runAddConnection(args: ParsedArgs, io: CommandIO): Promise<number> {
  const name = args.positionals[1]
  if (name === undefined) throw new UsageError('missing <name> after "connection"')
  if (args.positionals.length > 2) throw new UsageError(`unexpected argument "${args.positionals[2]}"`)
  const origin = stringFlag(args, 'origin')
  if (origin === undefined) throw new UsageError("missing --origin <url>: the API's https address")
  const auth = stringFlag(args, 'auth')
  if (auth === undefined) throw new UsageError('missing --auth <bearer|api-key|basic|none>: the kind of credential the API takes')
  const optional = (flag: string): string | undefined => stringFlag(args, flag)
  const root = resolveFrom(io.cwd, stringFlag(args, 'dir'))
  const header = optional('header')
  const items = optional('items')
  const id = optional('id')
  const page = optional('page')
  const source = optional('source')
  const path = optional('path')
  const added = await addConnection(root, {
    name,
    origin,
    auth,
    ...(header !== undefined ? { header } : {}),
    ...(items !== undefined ? { items } : {}),
    ...(id !== undefined ? { id } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(path !== undefined ? { path } : {}),
  })
  io.out(added.unchanged ? `Connection ${added.name} is declared already (${added.file})` : `Added connection ${added.name}`)
  if (!added.unchanged) io.out(`  wrote ${added.file}`)
  if (added.source) io.out(`  added source ${added.source.id} (${added.source.entityType} through ${added.name}) to ${added.source.receipt}`)
  io.out('')
  for (const line of added.next) io.out(line)
  return 0
}

export interface AddedPack {
  readonly id: string
  readonly version: string
  readonly hash: string
  /** The cache folder, project-relative: `.pwf/packs/<id>@<version>`. */
  readonly cachedIn: string
  /** The range added to `requires`: `^<major>.0.0`. */
  readonly range: string
}

/**
 * Installs a pack build (a `.pwpack` or folder, absolute) into the project at
 * `root`: its pack content into the cache, a pin by content hash and a
 * requirement in `pwpack.json`. Throws a {@link CommandFailure} for an
 * invalid pack or the project itself.
 */
export async function addPack(root: string, sourceAbs: string, expected?: { id: string; version: string }): Promise<AddedPack> {
  const doc = await readIdentityFile(root)
  return installPack(root, doc, await readPackSource(sourceAbs), sourceAbs, expected)
}

/**
 * {@link addPack} for a pack already read, into the project `doc`; `named` is
 * what the failures call it. With `expected`, a pack that is another id or
 * version is refused before anything is written.
 */
async function installPack(root: string, doc: IdentityJson, incoming: PackFolder, named: string, expected?: { id: string; version: string }): Promise<AddedPack> {
  const checked = validatePack(incoming)
  if (!checked.ok || !checked.identity) {
    throw new CommandFailure('PACK_INVALID', `${named} is not a valid pack`, {
      issues: checked.issues.filter((i) => i.severity === 'error'),
    })
  }
  const { id, version } = checked.identity
  if (expected && (id !== expected.id || version !== expected.version)) {
    throw new CommandFailure('PACK_INVALID', `${named} holds ${id}@${version}`)
  }
  if (id === doc.id) throw new CommandFailure('PACK_IS_PROJECT', `${id} is this project itself`)
  // Only the pack content is installed; the pin is the hash of exactly that.
  const content = shippedContent(incoming)
  const hash = hashPack(content)
  await writePackFolder(cacheDir(root, id, version), content)
  upsertPin(doc, { id, version, hash })
  upsertRequirement(doc, id, caretRange(version), version)
  await writeIdentityFile(root, doc)
  const kept = (Array.isArray(doc.requires) ? (doc.requires as { id?: string; range?: string }[]) : []).find((r) => r && typeof r === 'object' && r.id === id)?.range
  return { id, version, hash, cachedIn: cacheRelDir(id, version), range: kept ?? caretRange(version) }
}

/** Where the PhiWebs session lives and which services it talks to, for a pack named by its id; tests replace each. */
export interface AddPackDeps extends StoreOptions {
  /** The `--auth-url` flag, when given; else `PWF_AUTH_URL`, else PhiWebs' own. */
  readonly authUrl?: string
  /** The `--api-url` flag, when given; else `PWF_API_URL`, else PhiWebs' own. */
  readonly apiUrl?: string
  readonly fetch?: Fetch
  readonly now?: () => number
}

/**
 * The market connection of a signed-in session: the API, the access token and
 * how to renew it. Fails with NOT_SIGNED_IN when pwf is not signed in (or
 * `deps` is absent: there is no session to read).
 */
export async function marketOf(deps: AddPackDeps | undefined, what: string): Promise<MarketOptions> {
  if (!deps) throw marketFailure('NOT_SIGNED_IN', `${what} needs PhiWebs, and pwf is not signed in`)
  const api = apiUrl(deps.apiUrl, deps.env)
  // The tokens were made for one market API; they go to no other origin.
  const saved = await readTokens(authUrl(deps.authUrl, deps.env), deps)
  if (saved && new URL(saved.apiUrl ?? 'null:').origin !== new URL(api).origin) {
    throw marketFailure('API_MISMATCH', `${what}: you signed in for ${saved.apiUrl ?? 'another API'}, not ${api}; run \`pwf login --api-url ${api}\` to sign in for it`)
  }
  const session = await readSession(deps)
  if (!session) throw marketFailure('NOT_SIGNED_IN', `${what} needs PhiWebs, and pwf is not signed in`)
  const refresh = async (): Promise<string> => {
    const renewed = await refreshSession(deps)
    if (!renewed) throw marketFailure('NOT_SIGNED_IN', `${what} needs PhiWebs, and pwf is not signed in`)
    return renewed.accessToken
  }
  return { api, accessToken: session.accessToken, refresh, ...(deps.fetch ? { fetch: deps.fetch } : {}) }
}

/**
 * Installs the pack `arg` names into the project at `root`. A path (absolute,
 * or relative to `base`) that exists is a local `.pwpack` or folder; else an
 * argument starting with `@pwpack/` (optional `@<version>`) is a pack of the
 * PhiWebs market, downloaded with the signed-in organisation's licence,
 * checked against its sha256 and installed the same way. Without `deps`
 * there is no session to read: a pack id fails as signed out.
 */
export async function addPackFrom(root: string, base: string, arg: string, deps?: AddPackDeps): Promise<AddedPack> {
  const local = resolve(base, arg)
  const ref = existsSync(local) ? null : parsePackRef(arg)
  if (!ref) return addPack(root, local)
  const doc = await readIdentityFile(root)
  const fetched = await packFromPhiWebs(arg, ref, deps, await ensureProjectId(root, doc))
  return installPack(root, doc, fetched.folder, fetched.named, fetched.expected)
}

/** A pack downloaded from the PhiWebs market, read but not yet validated. */
export interface PhiWebsPack {
  readonly folder: PackFolder
  /** What failures call it: `<id>@<version> from PhiWebs`. */
  readonly named: string
  /** The id and version PhiWebs said it is. */
  readonly expected: { readonly id: string; readonly version: string }
}

/**
 * Downloads the pack `ref` names (`arg` as the user wrote it) from the market
 * for the project `projectId`: the version asked for, else the newest the
 * organisation's licence covers. Checks it against its sha256 and reads it.
 */
export async function packFromPhiWebs(arg: string, ref: PackRef, deps: AddPackDeps | undefined, projectId: string): Promise<PhiWebsPack> {
  const market = await marketOf(deps, arg)
  const chosen = chooseVersion(ref, await packVersions(ref.id, market))
  const source = await downloadVersion(ref.id, chosen, projectId, market)
  const name = `${source.id}@${source.version}`
  const folder = await openDownloaded(source)
  return { folder, named: `${name} from PhiWebs`, expected: { id: source.id, version: source.version } }
}

/** What `pwf add` reaches outside the process for a PhiWebs pack; tests replace each. */
export type AddDeps = Omit<AddPackDeps, 'env' | 'authUrl' | 'apiUrl'>

export async function runAdd(args: ParsedArgs, io: CommandIO, deps: AddDeps = {}): Promise<number> {
  if (args.positionals[0] === ADD_BLOCK) return runAddBlock(args, io)
  if (args.positionals[0] === ADD_CONNECTION) return runAddConnection(args, io)
  const source = args.positionals[0]
  if (source === undefined) throw new UsageError('missing <path-to.pwpack|dir|pack id>')
  const root = resolveFrom(io.cwd, stringFlag(args, 'dir'))
  const authUrl = stringFlag(args, 'auth-url')
  const api = stringFlag(args, 'api-url')
  const added = await addPackFrom(root, io.cwd, source, { ...deps, env: io.env, ...(authUrl ? { authUrl } : {}), ...(api ? { apiUrl: api } : {}) })
  io.out(`Added ${added.id}@${added.version}`)
  io.out(`  cached in ${added.cachedIn}`)
  io.out(`  pinned    ${added.hash}`)
  io.out(`  requires  ${added.range}`)
  return 0
}

export const add: Command = {
  name: 'add',
  summary: 'Install a pack (.pwpack, folder, or PhiWebs pack id) into the project and pin it, add a new block, or declare a connection',
  usage: `pwf add <path-to.pwpack|dir> [--dir <project>]
pwf add @pwpack/[<handle>/]<name>[@<version>] [--dir <project>] [--auth-url <url>] [--api-url <url>]
pwf add block <category>/<type> [--dir <project>]
pwf add connection <name> --origin <url> --auth <bearer|api-key|basic|none>
    [--header <name>] [--items <path>] [--id <field>]
    [--page <key> --source <id> --path </collection>] [--dir <project>]

  <path>         a .pwpack (or .tgz) archive, or a pwpack folder
  <pack id>      a pack of the PhiWebs market your organisation is licensed for (needs pwf login)
  --dir <path>   the project folder (default: the current folder)
${URL_HELP}

Validates the pack, copies its pack content (no tooling) to
.pwf/packs/<id>@<version>/, pins it in
pwpack.json packs[] by content hash and adds { id, range: ^<major>.0.0 } to
requires.

A pack id that is not an existing path is fetched from the PhiWebs market:
pwf lists the pack's versions, picks the one given or else the newest your
organisation's licence covers, asks for a signed download address (sending
this project's id, a UUID kept in pwpack.json as projectId), fetches it and
checks the bytes against the sha256 the market gave, then installs it as a
local file. The market's refusals are reported with what to do: NOT_ENTITLED
(no licence for the pack), VERSION_OUTSIDE_WINDOW (the version is newer than
the licence covers), PACK_SCOPED_TO_APP (the licence is for another project's
app), DOWNLOADS_SUSPENDED (the organisation's downloads are
suspended), and not being signed in.
Resolving packs from npm is not supported.

\`pwf add block <category>/<type>\` writes a new block into the pack or app
folder instead: atoms/blocks/<category>/<type>/manifest.json (id
<category>.<type>, no props yet, a knowledge skeleton to fill in) and
component.tsx (renders from its props, holds no words of its own). Both names
are kebab-case, 2–50 characters, starting with a letter. A type the folder
already has is refused. A pack folder named "block" is given as ./block.

\`pwf add connection <name>\` declares a connection to an outside API in
app/definitions/connections.json: { name, connector: "rest", config:
{ baseUrl, itemsPath, idField }, engine: { host: "{baseUrl}", path:
"/{entityType}", auth: { type }, read } }. It states where the API is
(--origin, https; plain http on localhost only) and the KIND of credential it
takes (--auth), never a credential: an origin with a user name, a password or
a query is refused, and no key, token or header value is written. --header
(api-key only) is the header the key goes in; it is printed for the host that
stores the key, not written to the app. --items is where the rows are in the
answer (default data), --id the field that identifies a row (default id).
With --page, --source and --path it also adds to that page's data
sources (its receipt's persistence entry, an engine service) the source { id, kind: "entity", entityType: <path
without its slash>, connector: <name> }, bound as {{<id>}}. Running it again
with the same connection only adds the source. A name declared in another
shape, or a source id the page has, is refused.`,
  run: (args, io) => guard('add', io, () => runAdd(args, io)),
}
