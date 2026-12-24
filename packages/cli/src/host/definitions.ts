/**
 * What the local host reads from the pwpack folder.
 *
 *   app/definitions/auth.json      who may enter (definitions.md, `auth.json`)
 *   app/definitions/entities.json  the collections the host keeps
 *   app/surfaces/<key>.receipt.json  the pages it serves
 *   app/content/<typeId>.json      the app's shipped records (data-protocol §6)
 *   app/data/<typeId>.jsonl | .json  development records, never published
 *
 * Read on every call, never cached: `pwf dev` edits these files while the
 * host runs, and a definition change must apply without a restart. An absent
 * file is "not declared"; an unreadable one is reported as an error rather
 * than guessed around.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { registrationOf, type IdentityRegistration } from '@pwfabric/contracts'
import { isRecordServerField, type RecordServerField } from '@pwfabric/contracts/record-write'

/** One declared provider (`auth.json` `providers[]`); the full declaration is `IdentityProvider` in contracts. */
export interface AuthProviderDeclaration {
  readonly id: string
  readonly label?: string
  readonly labelKey?: string
  readonly kind: 'oidc' | 'oauth2'
  readonly clientType: 'public' | 'confidential'
}

export interface AuthDeclaration {
  readonly required: boolean
  readonly topology: 'app' | 'external'
  readonly methods: readonly string[]
  /** Who may make an account — declared, or `registrationOf`'s default. */
  readonly registration: IdentityRegistration
  /** The declared third-party sign-ins (`providers`), as far as the host needs them: the button and how it is worded. */
  readonly providers?: readonly AuthProviderDeclaration[]
  readonly issuer?: {
    readonly issuer: string
    readonly clientId: string
    readonly scopes: readonly string[]
    readonly audience?: string
    /** The scope the door token is redeemed for (see runner `PwappAuth.doorScope`). */
    readonly doorScope?: string
    /** The resource (RFC 8707) the app's own access token is for: sent on the authorize and code requests, and the default of a connection that names none. */
    readonly resource?: string
    /** The base address of the app's API, for an external issuer: a `rest` source under it carries the visitor's token. */
    readonly apiBase?: string
    /** `false`: no `offline_access` is added to the scopes (no refresh token is asked for). Default: refresh is wanted. */
    readonly refresh?: boolean
    /** Stated endpoints win over discovery at `{issuer}/.well-known/openid-configuration`. */
    readonly authorizeUrl?: string
    readonly tokenUrl?: string
    /** Signing out also ends the session at the issuer: `true` (its discovered `end_session_endpoint`) or that endpoint's address. */
    readonly endSession?: true | string
    /** The token claim that holds the caller's stable id (default `sub`). */
    readonly subjectClaim?: string
    /** The token claim that holds the caller's e-mail (default `email`, believed only when `email_verified`). */
    readonly emailClaim?: string
    /** The issuer's key set when it is not on the issuer's origin (https). */
    readonly jwksUri?: string
  }
  readonly access: {
    readonly roles: readonly string[]
    readonly rules: readonly AccessRuleDeclaration[]
  }
}

/** The caller's value a `match` compares a record's field with (definitions, `access`). */
export type MatchCaller = '$caller.email' | '$caller.id'

/**
 * One access rule. `match` limits it to the records whose `field` holds the
 * caller's value — records assigned to the caller, not created by them. A
 * `match` that is not `{ field, equals: $caller.email | $caller.id }` is kept
 * as `invalid`: the rule grants nothing (a server never guesses wider).
 */
export interface AccessRuleDeclaration {
  readonly subject: string
  readonly model: string
  readonly rule: string
  readonly match?: { readonly field: string; readonly equals: MatchCaller } | 'invalid'
  /**
   * What an `aggregate` grant may count by (definitions, `access`): the
   * fields a `groupBy`, a `filter` or a summed `field` may name, and the
   * smallest group answered (`minGroup`, default 1). Under `minGroup` above 1
   * no answer covers fewer than `minGroup` records: a group that small is
   * left out of a grouped answer (whose total is recounted from the groups
   * kept), a filter is refused, and the plain total is withheld whenever the
   * rows are fewer than `minGroup` or a listed field has a group that small
   * (otherwise total minus groups would give it away). Without `aggregate`
   * fields the grant answers only the plain total. An identity field (owner, e-mail, a
   * person) is never usable, listed or not.
   */
  readonly aggregate?: AggregateDeclaration
}

/** A rule's `aggregate` options, as written (unusable entries dropped). */
export interface AggregateDeclaration {
  readonly fields: readonly string[]
  readonly minGroup: number
}

function aggregateOf(raw: unknown): AggregateDeclaration | undefined {
  if (!isObject(raw)) return undefined
  const min = raw.minGroup
  return {
    fields: strings(raw.fields),
    minGroup: typeof min === 'number' && Number.isInteger(min) && min >= 1 ? min : 1,
  }
}

const MATCH_CALLERS: ReadonlySet<string> = new Set(['$caller.email', '$caller.id'])

function matchOf(raw: unknown): AccessRuleDeclaration['match'] {
  if (raw === undefined) return undefined
  if (!isObject(raw) || typeof raw.field !== 'string' || !raw.field || typeof raw.equals !== 'string' || !MATCH_CALLERS.has(raw.equals)) {
    return 'invalid'
  }
  return { field: raw.field, equals: raw.equals as MatchCaller }
}

export interface EntityField {
  readonly name: string
  readonly type: string
  readonly required: boolean
  /** `enum` only: the values it may hold. */
  readonly values?: readonly string[]
  /** Set by the server, never by a client (definitions, "Server-owned fields"). */
  readonly server?: RecordServerField
  /** `number`: bounds and whole-number (definitions, "Field types"). */
  readonly min?: number
  readonly max?: number
  readonly integer?: boolean
  /** `text` and `email`: length in characters, and a pattern for the whole value (definitions, "Field types"). */
  readonly minLength?: number
  readonly maxLength?: number
  readonly pattern?: string
  /** The one value the field may hold (a consent box: `true`). */
  readonly mustBe?: unknown
  /** `relation`: the entity it points at. */
  readonly targetTypeId?: string
}

export interface EntityDeclaration {
  readonly typeId: string
  readonly displayName?: string
  readonly fields: readonly EntityField[]
  /** Field-name sets no two records may share (definitions, "Unique keys"). */
  readonly unique?: readonly (readonly string[])[]
}

/**
 * A file of the app folder the host cannot read as it must be: a mistake in
 * the app, not in the engine. `file` is its absolute path, which the message
 * starts with.
 */
export class AppFileError extends Error {
  constructor(
    readonly file: string,
    message: string,
  ) {
    super(message)
    this.name = 'AppFileError'
  }
}

function readJson(path: string): unknown {
  if (!existsSync(path)) return undefined
  const text = readFileSync(path, 'utf8')
  try {
    return JSON.parse(text) as unknown
  } catch (err) {
    throw new AppFileError(path, `${path} is not valid JSON: ${(err as Error).message}`)
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function providersOf(raw: unknown): AuthProviderDeclaration[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(isObject).flatMap((p): AuthProviderDeclaration[] =>
    typeof p.id === 'string' && p.id && (p.kind === 'oidc' || p.kind === 'oauth2')
      ? [
          {
            id: p.id,
            kind: p.kind,
            clientType: p.clientType === 'confidential' ? 'confidential' : 'public',
            ...(typeof p.label === 'string' && p.label ? { label: p.label } : {}),
            ...(typeof p.labelKey === 'string' && p.labelKey ? { labelKey: p.labelKey } : {}),
          },
        ]
      : []
  )
}

/** `undefined` when the app declares no `auth.json` (or an empty one). */
export function readAuth(root: string): AuthDeclaration | undefined {
  return authDeclarationOf(readJson(join(root, 'app', 'definitions', 'auth.json')))
}

/** `app/definitions/auth.json` as written, read; `undefined` when it is absent or empty. */
export function authDeclarationOf(raw: unknown): AuthDeclaration | undefined {
  if (!isObject(raw) || Object.keys(raw).length === 0) return undefined
  const topology = raw.topology === 'external' ? 'external' : 'app'
  const iss = isObject(raw.issuer) ? raw.issuer : undefined
  const access = isObject(raw.access) ? raw.access : {}
  const rules = (Array.isArray(access.rules) ? access.rules : [])
    .filter(isObject)
    .map((r): AccessRuleDeclaration => {
      const match = matchOf(r.match)
      const aggregate = aggregateOf(r.aggregate)
      return {
        subject: String(r.subject ?? ''),
        model: String(r.model ?? ''),
        rule: String(r.rule ?? ''),
        ...(match ? { match } : {}),
        ...(aggregate ? { aggregate } : {}),
      }
    })
  return {
    required: raw.required === true,
    topology,
    methods: strings(raw.methods),
    registration: registrationOf(raw),
    providers: providersOf(raw.providers),
    ...(iss && typeof iss.issuer === 'string' && typeof iss.clientId === 'string'
      ? {
          issuer: {
            issuer: iss.issuer,
            clientId: iss.clientId,
            scopes: Array.isArray(iss.scopes) ? strings(iss.scopes) : ['openid', 'profile', 'email'],
            ...(typeof iss.audience === 'string' && iss.audience ? { audience: iss.audience } : {}),
            ...(typeof iss.doorScope === 'string' && iss.doorScope ? { doorScope: iss.doorScope } : {}),
            ...(typeof iss.resource === 'string' && iss.resource ? { resource: iss.resource } : {}),
            ...(typeof iss.apiBase === 'string' && iss.apiBase ? { apiBase: iss.apiBase } : {}),
            ...(iss.refresh === false ? { refresh: false } : {}),
            ...(typeof iss.authorizeUrl === 'string' && iss.authorizeUrl ? { authorizeUrl: iss.authorizeUrl } : {}),
            ...(typeof iss.tokenUrl === 'string' && iss.tokenUrl ? { tokenUrl: iss.tokenUrl } : {}),
            ...(iss.endSession === true || (typeof iss.endSession === 'string' && iss.endSession) ? { endSession: iss.endSession } : {}),
            ...(typeof iss.subjectClaim === 'string' && iss.subjectClaim ? { subjectClaim: iss.subjectClaim } : {}),
            ...(typeof iss.emailClaim === 'string' && iss.emailClaim ? { emailClaim: iss.emailClaim } : {}),
            ...(typeof iss.jwksUri === 'string' && iss.jwksUri ? { jwksUri: iss.jwksUri } : {}),
          },
        }
      : {}),
    access: { roles: strings(access.roles), rules },
  }
}

export function readEntities(root: string): EntityDeclaration[] {
  return entityDeclarationsOf(readJson(join(root, 'app', 'definitions', 'entities.json')))
}

/** `app/definitions/entities.json` as written, read. */
export function entityDeclarationsOf(raw: unknown): EntityDeclaration[] {
  const list = isObject(raw) && Array.isArray(raw.entities) ? raw.entities : []
  return list.filter(isObject).flatMap((e) => {
    if (typeof e.typeId !== 'string' || !e.typeId) return []
    const fields = (Array.isArray(e.fields) ? e.fields : []).filter(isObject).flatMap((f): EntityField[] =>
      typeof f.name === 'string' && f.name
        ? [
            {
              name: f.name,
              type: typeof f.type === 'string' ? f.type : 'text',
              required: f.required === true,
              ...(Array.isArray(f.values) ? { values: strings(f.values) } : {}),
              ...(isRecordServerField(f.server) ? { server: f.server } : {}),
              ...(typeof f.min === 'number' ? { min: f.min } : {}),
              ...(typeof f.max === 'number' ? { max: f.max } : {}),
              ...(f.integer === true ? { integer: true } : {}),
              ...(typeof f.minLength === 'number' ? { minLength: f.minLength } : {}),
              ...(typeof f.maxLength === 'number' ? { maxLength: f.maxLength } : {}),
              ...(typeof f.pattern === 'string' && f.pattern ? { pattern: f.pattern } : {}),
              ...('mustBe' in f && f.mustBe !== undefined ? { mustBe: f.mustBe } : {}),
              ...(typeof f.targetTypeId === 'string' && f.targetTypeId ? { targetTypeId: f.targetTypeId } : {}),
            },
          ]
        : []
    )
    return [
      {
        typeId: e.typeId,
        ...(typeof e.displayName === 'string' ? { displayName: e.displayName } : {}),
        fields,
        ...(Array.isArray(e.unique)
          ? { unique: e.unique.filter(Array.isArray).map((k) => strings(k)).filter((k) => k.length > 0) }
          : {}),
      },
    ]
  })
}

/** A collection name (and a page key's one segment): a file name, never a path. */
export const PAGE_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

/**
 * A page key: one name, or names joined by `/` for a page in a folder of
 * `app/surfaces/` (`docs/intro` is `app/surfaces/docs/intro.receipt.json`).
 * Each segment starts with a letter or digit, so none is `.` or `..`.
 */
export const PAGE_PATH = /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/

/** The page keys `app/surfaces/` holds receipts for, folders included (`docs/intro`), sorted. */
export function surfaceKeys(root: string): string[] {
  const dir = join(root, 'app', 'surfaces')
  if (!existsSync(dir)) return []
  const keys: string[] = []
  const walk = (at: string, prefix: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(at, entry.name), `${prefix}${entry.name}/`)
      else if (entry.name.endsWith('.receipt.json')) keys.push(`${prefix}${entry.name.slice(0, -'.receipt.json'.length)}`)
    }
  }
  walk(dir, '')
  return keys.filter((k) => PAGE_PATH.test(k)).sort()
}

/** The app's layout (`app/layout.receipt.json`, receipt §4), or undefined. */
export function readLayoutReceipt(root: string): Record<string, unknown> | undefined {
  const raw = readJson(join(root, 'app', 'layout.receipt.json'))
  return isObject(raw) && Array.isArray(raw['blocks']) ? raw : undefined
}

export function readReceipt(root: string, key: string): Record<string, unknown> | undefined {
  if (!PAGE_PATH.test(key)) return undefined
  const raw = readJson(join(root, 'app', 'surfaces', `${key}.receipt.json`))
  return isObject(raw) ? raw : undefined
}

/**
 * The app's sign-in screen (`pwpack.json` `app.signIn`), or undefined. It is
 * the one page served to a visitor who has not signed in to an app that
 * requires it — the screen they sign in on.
 */
export function readSignInKey(root: string): string | undefined {
  const identity = readJson(join(root, 'pwpack.json'))
  const app = isObject(identity) ? identity['app'] : undefined
  const key = isObject(app) ? app['signIn'] : undefined
  return typeof key === 'string' && PAGE_PATH.test(key) ? key : undefined
}

/**
 * Seed rows for one collection: the app's content, then its development data.
 *
 * Two folders, one shape (data-protocol §6):
 *  - `app/content/<typeId>.json` — records the app ships for every visitor; a
 *    publisher inserts each one the record store does not hold yet.
 *  - `app/data/<typeId>.json` — development and test records; never published.
 * A data row with the id of a content row replaces it here, so a developer can
 * try a variant without editing the content.
 */
export function readSeed(root: string, typeId: string): Record<string, unknown>[] {
  if (!PAGE_KEY.test(typeId)) return []
  const rows = new Map<string, Record<string, unknown>>()
  let anonymous = 0
  for (const row of [...readRecordsFile(join(root, 'app', 'content'), typeId), ...readRecordsFile(join(root, 'app', 'data'), typeId)]) {
    const id = typeof row.id === 'string' || typeof row.id === 'number' ? String(row.id) : `\0${anonymous++}`
    rows.set(id, row)
  }
  return [...rows.values()]
}

/**
 * `<dir>/<typeId>.json` holding `{ "data": [ …records ] }` — the same `data`
 * envelope a record list answer uses. A record may carry its own `id`;
 * `createdAt`/`updatedAt` are filled when absent. Also accepted, for
 * hand-written files only: `<dir>/<typeId>.jsonl`, one JSON object per line
 * (blank lines skipped), read when no `.json` file exists.
 */
function readRecordsFile(dir: string, typeId: string): Record<string, unknown>[] {
  const jsonPath = join(dir, `${typeId}.json`)
  const json = readJson(jsonPath)
  if (json !== undefined) {
    if (!isObject(json) || !Array.isArray(json.data)) {
      throw new AppFileError(jsonPath, `${jsonPath} must be { "data": [ ...records ] }`)
    }
    return json.data.filter(isObject)
  }
  const jsonl = join(dir, `${typeId}.jsonl`)
  if (!existsSync(jsonl)) return []
  return readFileSync(jsonl, 'utf8')
    .split(/\r?\n/)
    .map((line, i) => [line.trim(), i + 1] as const)
    .filter(([line]) => line !== '')
    .map(([line, n]) => {
      let row: unknown
      try {
        row = JSON.parse(line)
      } catch {
        throw new AppFileError(jsonl, `${jsonl}:${n} is not valid JSON`)
      }
      if (!isObject(row)) throw new AppFileError(jsonl, `${jsonl}:${n} is not a JSON object`)
      return row
    })
}

/**
 * The envelope `pwpack/auth.json` of an app whose identity is an external issuer
 * (`topology: "external"`), written from `app/definitions/auth.json`: what the
 * runner needs to start a PKCE sign-in at that issuer on any static host.
 * `issuer` and `apiBase` may be replaced (a local host answers for both; a
 * replaced issuer drops the stated endpoints, which belong to the declared
 * one). `undefined` when the declaration is not an external issuer.
 */
export function externalAuthEnvelope(
  auth: AuthDeclaration | undefined,
  override: { readonly issuer?: string; readonly apiBase?: string } = {}
): Record<string, unknown> | undefined {
  if (!auth || auth.topology !== 'external' || !auth.issuer) return undefined
  const i = auth.issuer
  const scopes = i.refresh === false || i.scopes.includes('offline_access') ? [...i.scopes] : [...i.scopes, 'offline_access']
  const apiBase = override.apiBase ?? i.apiBase
  return {
    provider: 'oauth2-pkce',
    issuer: override.issuer ?? i.issuer,
    clientId: i.clientId,
    scopes,
    ...(i.authorizeUrl && override.issuer === undefined ? { authorizeUrl: i.authorizeUrl } : {}),
    ...(i.tokenUrl && override.issuer === undefined ? { tokenUrl: i.tokenUrl } : {}),
    // Asked of another issuer, it is that one's own endpoint.
    ...(i.endSession ? { endSession: override.issuer === undefined ? i.endSession : true } : {}),
    ...(i.audience ? { audience: i.audience } : {}),
    ...(i.doorScope ? { doorScope: i.doorScope } : {}),
    ...(i.resource ? { resource: i.resource } : {}),
    ...(apiBase ? { apiBase } : {}),
  }
}
