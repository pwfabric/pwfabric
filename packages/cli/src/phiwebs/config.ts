/**
 * Where `pwf login` keeps what it knows: the auth service it signed in to and
 * the tokens. Everything lives in the user's
 * config folder — `%APPDATA%\pwfabric` on Windows, `$XDG_CONFIG_HOME/pwfabric`
 * or `~/.config/pwfabric` elsewhere — in files only the user may read.
 *
 * Nothing here is used by the account-free commands: they never read it.
 */
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { CommandFailure } from '../commands/lib/failure.js'

/** The PhiWebs auth service `pwf login` signs in to unless told otherwise (OIDC issuer). */
export const DEFAULT_AUTH_URL = 'https://auth.phiwebs.com'
/** Environment variable naming another auth service (local or staging work); `--auth-url` wins over it. */
export const AUTH_URL_ENV = 'PWF_AUTH_URL'

/** The PhiWebs market API (packs, licences, downloads) unless told otherwise. */
export const DEFAULT_API_URL = 'https://api.phiwebs.com'
/** Environment variable naming another market API; `--api-url` wins over it. */
export const API_URL_ENV = 'PWF_API_URL'

/** The OIDC client registered for pwf at the auth service (a native client, PKCE, loopback redirect). */
export const DEFAULT_CLIENT_ID = 'pwf-cli'
/** The resource (RFC 8707) pwf's tokens are for: the market API. */
export const DEFAULT_RESOURCE = 'urn:phiwebs:market'
/**
 * The audience of a market token (`aud`). The auth service also issues a
 * read-only `platform` token, for its own account panel only; pwf neither asks
 * for it nor keeps one: downloads take the market's own audience.
 */
export const MARKET_AUDIENCE = 'market'
/** What pwf asks the market for: list packs and versions, read licences, download. */
export const MARKET_SCOPES: readonly string[] = ['packs:read', 'licences:read', 'downloads:read']

/** Tokens saved per auth service. */
export const CREDENTIALS_FILE = 'credentials.json'
/** The licence public key, saved per API, so a licence file verifies offline afterwards. */
export const LICENCE_KEY_FILE = 'licence-keys.json'

export type Env = Readonly<Record<string, string | undefined>>

/** Where the files live and how time is read; tests point these elsewhere. */
export interface StoreOptions {
  readonly env: Env
  readonly platform?: NodeJS.Platform
  readonly home?: string
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** Whether `url` is http on this machine (the only place plain http is accepted). */
export function isLoopback(url: URL): boolean {
  return LOOPBACK.has(url.hostname)
}

/** The auth service to sign in to: `flag`, else `PWF_AUTH_URL`, else the default; https only (http on this machine). */
export function authUrl(flag: string | undefined, env: Env): string {
  return normalisedUrl(flag ?? env[AUTH_URL_ENV] ?? DEFAULT_AUTH_URL)
}

/** The market API to talk to: `flag`, else `PWF_API_URL`, else the default; https only (http on this machine). */
export function apiUrl(flag: string | undefined, env: Env): string {
  return normalisedUrl(flag ?? env[API_URL_ENV] ?? DEFAULT_API_URL)
}

/** `raw` as origin plus path without a trailing slash; https only, except http on this machine. */
export function normalisedUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new CommandFailure('SERVER_INVALID', `"${raw}" is not a URL`)
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url))) {
    throw new CommandFailure('SERVER_INVALID', `${raw}: the server must be https (http only on localhost)`)
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/** The folder the files live in. */
export function configDir(options: StoreOptions): string {
  const platform = options.platform ?? process.platform
  const home = options.home ?? homedir()
  if (platform === 'win32') {
    const appData = options.env['APPDATA']
    return join(appData && isAbsolute(appData) ? appData : join(home, 'AppData', 'Roaming'), 'pwfabric')
  }
  const xdg = options.env['XDG_CONFIG_HOME']
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, '.config'), 'pwfabric')
}

/** A signed-in session with one auth service. */
export interface SavedTokens {
  readonly accessToken: string
  readonly refreshToken?: string
  /** Epoch milliseconds; absent when the server said nothing about expiry. */
  readonly expiresAt?: number
  readonly scope?: string
  readonly clientId: string
  readonly resource: string
  /** The market API these tokens were made for: they are never sent to another origin. */
  readonly apiUrl: string
  readonly tokenEndpoint: string
  readonly revocationEndpoint?: string
  /** Who the tokens are for, as the server's tokens said at sign-in and at every refresh. */
  readonly email?: string
  readonly organisationId?: string
}

type Store<T> = { [server: string]: T }

async function readStore<T>(file: string): Promise<Store<T>> {
  const text = await readFile(file, 'utf8').catch(() => null)
  if (text === null) return {}
  try {
    const value = JSON.parse(text) as { servers?: unknown }
    return value.servers && typeof value.servers === 'object' ? (value.servers as Store<T>) : {}
  } catch {
    return {}
  }
}

/**
 * Writes a store readable by the user only: the folder 0700, the file 0600,
 * written beside and renamed into place so a crash never leaves half a file.
 * (On Windows the modes are not applied; the user's own profile folder is
 * what keeps the file private there.)
 */
async function writeStore<T>(dir: string, name: string, servers: Store<T>): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, name)
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify({ servers }, null, 2)}\n`, { mode: 0o600 })
  await chmod(temp, 0o600)
  await rename(temp, file)
}

export async function readTokens(server: string, options: StoreOptions): Promise<SavedTokens | null> {
  return (await readStore<SavedTokens>(join(configDir(options), CREDENTIALS_FILE)))[server] ?? null
}

export async function saveTokens(server: string, tokens: SavedTokens, options: StoreOptions): Promise<void> {
  const dir = configDir(options)
  const all = await readStore<SavedTokens>(join(dir, CREDENTIALS_FILE))
  all[server] = tokens
  await writeStore(dir, CREDENTIALS_FILE, all)
}

/** Forgets one server's tokens; deletes the file when no server is left in it. */
export async function deleteTokens(server: string, options: StoreOptions): Promise<void> {
  const dir = configDir(options)
  const all = await readStore<SavedTokens>(join(dir, CREDENTIALS_FILE))
  delete all[server]
  if (Object.keys(all).length === 0) await rm(join(dir, CREDENTIALS_FILE), { force: true })
  else await writeStore(dir, CREDENTIALS_FILE, all)
}

/** A licence public key as the market serves it (`/.well-known/licence-public-key`), saved per API. */
export interface SavedLicenceKey {
  readonly keyId: string
  readonly publicKeyPem: string
}

export async function readLicenceKey(api: string, options: StoreOptions): Promise<SavedLicenceKey | null> {
  return (await readStore<SavedLicenceKey>(join(configDir(options), LICENCE_KEY_FILE)))[api] ?? null
}

export async function saveLicenceKey(api: string, key: SavedLicenceKey, options: StoreOptions): Promise<void> {
  const dir = configDir(options)
  const all = await readStore<SavedLicenceKey>(join(dir, LICENCE_KEY_FILE))
  all[api] = key
  await writeStore(dir, LICENCE_KEY_FILE, all)
}
