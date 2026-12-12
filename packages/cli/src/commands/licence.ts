/**
 * `pwf licence verify <file>` — checks a signed PhiWebs licence file offline.
 * The only network use is the public key, fetched once and cached (or given
 * with `--key`, then there is none).
 */
import { readFile } from 'node:fs/promises'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { guard, stringFlag, UsageError } from './lib/flags.js'
import { CommandFailure } from './lib/failure.js'
import { resolveFrom } from './lib/project.js'
import { printable } from './lib/printable.js'
import { stripBom } from './lib/identity.js'
import { apiUrl, readLicenceKey, saveLicenceKey, type StoreOptions } from '../phiwebs/config.js'
import { fetchLicenceKey } from '../phiwebs/market.js'
import type { Fetch } from '../phiwebs/oauth.js'
import { licenceFileSchema, verifyLicenceFile, type LicenceFile } from '../phiwebs/licence.js'
import { API_URL_HELP } from './login.js'

export interface LicenceDeps {
  readonly fetch?: Fetch
  readonly platform?: NodeJS.Platform
  readonly home?: string
}

async function readFileText(path: string, what: string): Promise<string> {
  try {
    return stripBom(await readFile(path, 'utf8'))
  } catch {
    throw new CommandFailure('FILE_NOT_FOUND', `cannot read ${what} ${path}`)
  }
}

async function readLicence(path: string): Promise<LicenceFile> {
  const text = await readFileText(path, 'the licence file')
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new CommandFailure('LICENCE_INVALID', `${path} is not JSON`)
  }
  const parsed = licenceFileSchema.safeParse(json)
  if (!parsed.success) throw new CommandFailure('LICENCE_INVALID', `${path} is not a phiwebs-licence/1 file`)
  return parsed.data
}

/** The public key to verify with: the `--key` file, else the cached key of the API, else the API's (fetched once, then cached). */
async function publicKeyFor(file: LicenceFile, keyPath: string | undefined, api: string, store: StoreOptions, fetchImpl: Fetch | undefined, cwd: string): Promise<string> {
  if (keyPath) return readFileText(resolveFrom(cwd, keyPath), 'the key file')
  const cached = await readLicenceKey(api, store)
  if (cached && cached.keyId === file.signature.keyId) return cached.publicKeyPem
  const fetched = await fetchLicenceKey(api, fetchImpl)
  if (fetched.keyId !== file.signature.keyId) {
    throw new CommandFailure('LICENCE_KEY_UNKNOWN', `the file is signed with key ${file.signature.keyId}, but ${api} publishes key ${printable(fetched.keyId)}`)
  }
  await saveLicenceKey(api, fetched, store)
  return fetched.publicKeyPem
}

export async function runLicence(args: ParsedArgs, io: CommandIO, deps: LicenceDeps = {}): Promise<number> {
  if (args.positionals[0] !== 'verify') throw new UsageError('use `pwf licence verify <file>`')
  const path = args.positionals[1]
  if (path === undefined) throw new UsageError('missing <file>')
  if (args.positionals.length > 2) throw new UsageError(`unexpected argument "${args.positionals[2]}"`)
  const file = await readLicence(resolveFrom(io.cwd, path))
  const store: StoreOptions = { env: io.env, ...(deps.platform ? { platform: deps.platform } : {}), ...(deps.home ? { home: deps.home } : {}) }
  const pem = await publicKeyFor(file, stringFlag(args, 'key'), apiUrl(stringFlag(args, 'api-url'), io.env), store, deps.fetch, io.cwd)
  let ok: boolean
  try {
    ok = verifyLicenceFile(file, pem)
  } catch (e) {
    throw new CommandFailure('LICENCE_KEY_INVALID', (e as Error).message)
  }
  if (!ok) throw new CommandFailure('LICENCE_INVALID', `the signature of ${path} does not match its content: the file was changed, or it was not signed with this key`)
  const { licence, signature } = file
  io.out(`Licence ${printable(licence.licenceId)}: signature valid (key ${signature.keyId})`)
  io.out(`  organisation  ${printable(licence.organisationId)}`)
  io.out(`  issued        ${printable(licence.issuedAt)}`)
  io.out(licence.grants.length === 0 ? '  grants        none' : '  grants')
  for (const g of licence.grants) io.out(`    ${printable(g.packId)}  covers versions released until ${printable(g.coversUntil)}`)
  return 0
}

export const licenceCommand: Command = {
  name: 'licence',
  summary: 'Verify a signed PhiWebs licence file offline',
  usage: `pwf licence verify <file> [--key <pem file>] [--api-url <url>]

  <file>           a phiwebs-licence/1 file (from your PhiWebs account)
  --key <file>     the market's public key (SPKI PEM): verifies with no network at all
${API_URL_HELP}

Checks the Ed25519 signature over the licence and shows its organisation and
grants (each pack and the date until which its versions are covered). Without
--key the public key is fetched once from <api>/.well-known/licence-public-key
and kept in your config folder, so later checks are offline. Exit 1 when the
signature does not match.`,
  run: (args, io) => guard('licence', io, () => runLicence(args, io)),
}
