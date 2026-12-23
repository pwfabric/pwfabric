/**
 * The app's own records, in memory (data-protocol §5).
 *
 * One collection per entity type declared in `app/definitions/entities.json`,
 * seeded on first use from `app/content/` then `app/data/` (see `readSeed`). A
 * record is `{ …fields, id, entityType, createdAt, updatedAt }`, fields spread
 * at the top level like the reference server's.
 *
 * ACCESS is the app's `auth.json` `access.rules` (definitions, `access`):
 *
 *  - `required: true`: every data request needs a session (`401`).
 *  - With no rule at all, every model is open to every visitor; once the app
 *    declares a rule, a model no rule names is closed.
 *  - A `count` grant answers the plain, unfiltered `/count` only.
 *  - An `aggregate` grant answers every `/count` and `/aggregate` — with a
 *    filter, a sum, an average, a `groupBy` — over EVERY row, and never a
 *    row: likes per item, votes per option, without the list of who voted.
 *    It counts only by the fields its rule's `aggregate.fields` lists (never
 *    an identity field: owner, e-mail, a person, a `match` field), takes no
 *    `search`, and leaves out a group smaller than `aggregate.minGroup`
 *    (aggregateScopeOf): grouped or filtered by a voter, a number says who
 *    voted for what. A caller who may `list` every row keeps every query.
 *  - A model some rule names is closed: a request passes when a rule whose
 *    subject matches the caller (`public`, `member`, or one of the caller's
 *    roles) grants its verb. `own` limits the grant to the caller's records.
 *  - A rule's `match` ({ field, equals: $caller.email | $caller.id }) limits
 *    it to the records whose field holds the caller's value — records staff
 *    ASSIGNED to the caller (an invoice, a grade), where `own` is only who
 *    created one. A matched field is written with the caller's own value or
 *    by a role that may update every record (guardMatchFields); anyone else
 *    is refused `403`.
 *  - Refused: `401 SIGN_IN_REQUIRED` without a session, `403 FORBIDDEN` with
 *    one; a record outside an `own` or `match` grant is `404`.
 *
 * PAGES. A list answers `limit` rows (default {@link DEFAULT_PAGE}, at most
 * {@link MAX_PAGE}) after `filter` and `sort`, from `offset`; `meta` states the
 * `total` that matched, the `limit` and `offset` applied, and `truncated`
 * when no limit was asked and the default page left rows out.
 *
 * The development user carries every role `access.roles` declares, so the
 * author can try the app as staff; any other e-mail signs in as a plain member.
 *
 * WHERE THE DECLARATIONS COME FROM (`RecordStoreOptions`). The local host
 * reads them from the app folder on every call (`root`), so an edit applies
 * at once. A host with no disk — a Worker — hands them over instead: the
 * entity list, the seed rows, and how a relation's target is checked. Either
 * way the decisions below are the same.
 *
 * READ-ONLY (`readOnly`, `pwf run`): every refusal a write meets under
 * `pwf dev` comes first — `401` to a caller who must sign in, `403 FORBIDDEN`
 * to one the rules do not grant, `404` for a record outside their reach —
 * and only a write the caller could make is refused with `403 READ_ONLY`.
 * Refusing it before the session check told a signed-out visitor "failed"
 * where the app has a sign-in prompt.
 *
 * WRITES follow the record write contract (`prepareRecordWrite` in
 * `@pwfabric/contracts`, definitions "Server-owned fields"): a field the
 * entity does not declare is refused, declared types are checked, and the
 * fields declared `server` are set here — a client value for one is refused.
 */

import { randomUUID } from 'node:crypto'
import { HostError } from './http.js'
import { isIdentityField, prepareRecordWrite } from '@pwfabric/contracts/record-write'
import { readEntities, readSeed, type AuthDeclaration, type EntityDeclaration, type MatchCaller } from './definitions.js'
import { aggregateGrouped, filterFields, matches, matchesSearch, searchWords, parseFilter, parseSort, sortRows, type AggregateResult, type Filter, type Row } from './query.js'
import type { Principal } from './tokens.js'

export type Scope = 'project' | 'owner'

/** The verbs a rule grants (`read` and `write` expand to these). */
export type AccessVerb = 'create' | 'list' | 'view' | 'update' | 'delete' | 'count' | 'aggregate'
/** What one verb allows the caller: nothing, their own records, or every record. */
export type AccessReach = 'none' | 'own' | 'all'
type Verb = AccessVerb
type Reach = AccessReach
export type Access = Readonly<Record<Verb, Reach>>

const VERBS: Readonly<Record<string, readonly Verb[]>> = {
  create: ['create'],
  list: ['list'],
  view: ['view'],
  update: ['update'],
  delete: ['delete'],
  count: ['count'],
  aggregate: ['aggregate'],
  read: ['list', 'view'],
  write: ['create', 'update', 'delete'],
}

const norm = (s: string): string => s.toLowerCase().replace(/[\s_-]/g, '')

/** The field a record names its owner in: the one declared `server: "owner"`. */
function ownerFieldOf(entity: EntityDeclaration): string | undefined {
  return entity.fields.find((f) => f.server === 'owner')?.name
}

/** Run a write through the contract; a refusal is the host's `400 VALIDATION_FAILED`. */
function prepared(
  entity: EntityDeclaration,
  body: Record<string, unknown>,
  op: 'create' | 'update',
  caller: Caller,
  now: string,
  relationReadable?: (targetTypeId: string, id: string) => boolean
): Record<string, unknown> {
  const result = prepareRecordWrite({
    fields: entity.fields,
    body,
    op,
    ...(caller.principal ? { callerId: caller.principal.id } : {}),
    ...(caller.principal ? { callerName: caller.principal.displayName || caller.principal.email } : {}),
    now,
    ...(relationReadable ? { relationReadable } : {}),
  })
  if (!result.ok) throw new HostError(400, result.code, result.message)
  return result.fields
}

/**
 * The words of a rule: verbs and `own`; anything else is ignored. `none`
 * grants nothing: it names a model no visitor may touch (a host may still let
 * its owners in), so the model is not reported as missing a rule.
 */
export function parseRule(rule: string): { verbs: Verb[]; own: boolean; unknown: string[] } {
  const verbs = new Set<Verb>()
  const unknown: string[] = []
  let own = false
  for (const word of rule.toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    if (word === 'none') continue
    if (word === 'own') own = true
    else if (VERBS[word]) for (const v of VERBS[word]) verbs.add(v)
    else unknown.push(word)
  }
  return { verbs: [...verbs], own, unknown }
}

/** One limited grant: the records the caller created (`own`), whose `match` field holds the caller's value, or both. */
export interface AccessLimit {
  readonly own: boolean
  readonly match?: { readonly field: string; readonly equals: MatchCaller }
}

/**
 * What one verb allows: every record (`all`), or the records any of `limits`
 * reaches (rules add up), or — neither — nothing.
 */
export interface AccessGrant {
  readonly all: boolean
  readonly limits: readonly AccessLimit[]
}

export type Grants = Readonly<Record<Verb, AccessGrant>>

interface CallerRoles {
  readonly principal: Principal | undefined
  readonly roles: readonly string[]
}

const NONE: AccessGrant = { all: false, limits: [] }
const ALL: AccessGrant = { all: true, limits: [] }
const OPEN_GRANTS: Grants = { create: ALL, list: ALL, view: ALL, update: ALL, delete: ALL, count: ALL, aggregate: ALL }
const CLOSED_GRANTS: Grants = { create: NONE, list: NONE, view: NONE, update: NONE, delete: NONE, count: NONE, aggregate: NONE }

function namesOf(entity: EntityDeclaration): Set<string> {
  return new Set([norm(entity.typeId), ...(entity.displayName ? [norm(entity.displayName)] : [])])
}

/** The rules naming `entity` — `undefined` when the app declares no rule at all (open). */
function rulesOf(entity: EntityDeclaration, auth: AuthDeclaration | undefined): AuthDeclaration['access']['rules'] | undefined {
  const declared = auth?.access.rules ?? []
  if (declared.length === 0) return undefined
  const names = namesOf(entity)
  return declared.filter((r) => names.has(norm(r.model)))
}

/**
 * A rule's `match`, when the entity can honour it: a declared field the
 * server does not own. Anything else makes the rule grant nothing — a server
 * never reads a broken limit as no limit.
 */
function usableMatch(entity: EntityDeclaration, match: AuthDeclaration['access']['rules'][number]['match']): AccessLimit['match'] | 'unusable' | undefined {
  if (match === undefined) return undefined
  if (match === 'invalid') return 'unusable'
  const field = entity.fields.find((f) => f.name === match.field)
  if (!field || field.server !== undefined) return 'unusable'
  return match
}

/** The caller's value a match compares with, or undefined when they have none (signed out, no e-mail). */
function callerValue(principal: Principal | undefined, equals: MatchCaller): string | undefined {
  if (!principal) return undefined
  if (equals === '$caller.id') return principal.id || undefined
  const email = principal.email.trim().toLowerCase()
  return email || undefined
}

/** Whether a record's field value is the caller's (e-mail trimmed and without case, id exactly). */
function matchesCaller(value: unknown, principal: Principal | undefined, equals: MatchCaller): boolean {
  const mine = callerValue(principal, equals)
  if (mine === undefined || typeof value !== 'string') return false
  return equals === '$caller.email' ? value.trim().toLowerCase() === mine : value === mine
}

/**
 * What `caller` (with `roles`) may do with `entity` under the app's rules,
 * verb by verb, with the limits (`own`, `match`) that bound each grant.
 *
 * An app that declares no access rule at all leaves every model open. Once it
 * declares one, a model no rule names is closed: nobody listed it, so nobody
 * was granted it (a collection only a receipt reads must be named to be read).
 */
export function grantsOf(entity: EntityDeclaration, auth: AuthDeclaration | undefined, caller: CallerRoles): Grants {
  const rules = rulesOf(entity, auth)
  if (rules === undefined) return OPEN_GRANTS
  if (rules.length === 0) return CLOSED_GRANTS
  const grants: Record<Verb, { all: boolean; limits: AccessLimit[] }> = {
    create: { all: false, limits: [] },
    list: { all: false, limits: [] },
    view: { all: false, limits: [] },
    update: { all: false, limits: [] },
    delete: { all: false, limits: [] },
    count: { all: false, limits: [] },
    aggregate: { all: false, limits: [] },
  }
  for (const r of rules) {
    const subject = r.subject.trim()
    const applies =
      subject === 'public' || (caller.principal !== undefined && (subject === 'member' || caller.roles.includes(subject)))
    if (!applies) continue
    const match = usableMatch(entity, r.match)
    if (match === 'unusable') continue
    const { verbs, own } = parseRule(r.rule)
    for (const verb of verbs) {
      const g = grants[verb]
      // `own` and `match` never limit create: the guard on matched fields
      // (guardMatchFields) decides what a create may say.
      if ((!own && !match) || verb === 'create') {
        g.all = true
        continue
      }
      // A visitor who is not signed in owns no record and matches none.
      if (own && !caller.principal) continue
      if (match && callerValue(caller.principal, match.equals) === undefined) continue
      g.limits.push({ own, ...(match ? { match } : {}) })
    }
  }
  return grants
}

/** A grant as the three reaches of `Access`: every record, a limited set (`own`, `match`), or none. */
const reachOf = (g: AccessGrant): Reach => (g.all ? 'all' : g.limits.length > 0 ? 'own' : 'none')

/**
 * What `caller` (with `roles`) may do with `entity`, verb by verb, as a
 * reach: `all`, `own` (a limited set — the caller's own records, or those a
 * `match` assigns them), or `none`. See {@link grantsOf} for the limits.
 */
export function accessOf(entity: EntityDeclaration, auth: AuthDeclaration | undefined, caller: CallerRoles): Access {
  const g = grantsOf(entity, auth, caller)
  return {
    create: reachOf(g.create),
    list: reachOf(g.list),
    view: reachOf(g.view),
    update: reachOf(g.update),
    delete: reachOf(g.delete),
    count: reachOf(g.count),
    aggregate: reachOf(g.aggregate),
  }
}

/**
 * What an `aggregate`-only caller may count by: the fields the `aggregate`
 * rules that apply to them list in `aggregate.fields` (rules add up), less
 * every identity field — the owner, an e-mail, a person, a `match` field —
 * and the smallest group answered, the largest `aggregate.minGroup` (1).
 */
export interface AggregateScope {
  readonly fields: ReadonlySet<string>
  readonly minGroup: number
}

export function aggregateScopeOf(entity: EntityDeclaration, auth: AuthDeclaration | undefined, caller: CallerRoles): AggregateScope {
  const declared = new Map(entity.fields.map((f) => [f.name, f]))
  const matched = matchedFields(entity, auth)
  const fields = new Set<string>()
  let minGroup = 1
  for (const r of rulesOf(entity, auth) ?? []) {
    const subject = r.subject.trim()
    const applies =
      subject === 'public' || (caller.principal !== undefined && (subject === 'member' || caller.roles.includes(subject)))
    if (!applies || r.match !== undefined) continue
    const { verbs, own } = parseRule(r.rule)
    if (own || !verbs.includes('aggregate') || !r.aggregate) continue
    minGroup = Math.max(minGroup, r.aggregate.minGroup)
    for (const name of r.aggregate.fields) {
      const field = declared.get(name)
      if (field && !isIdentityField(field) && !matched.has(name)) fields.add(name)
    }
  }
  return { fields, minGroup }
}

/** Whether `grant` reaches a stored record for `principal`. */
function reaches(grant: AccessGrant, stored: Stored, principal: Principal | undefined): boolean {
  if (grant.all) return true
  return grant.limits.some(
    (l) =>
      (!l.own || (principal !== undefined && stored.owner === principal.id)) &&
      (!l.match || matchesCaller(stored.record[l.match.field], principal, l.match.equals))
  )
}

/** The fields some `match` of `entity`'s rules names, with the caller values they are compared with. */
function matchedFields(entity: EntityDeclaration, auth: AuthDeclaration | undefined): Map<string, Set<MatchCaller>> {
  const out = new Map<string, Set<MatchCaller>>()
  for (const r of rulesOf(entity, auth) ?? []) {
    const m = usableMatch(entity, r.match)
    if (!m || m === 'unusable') continue
    const set = out.get(m.field) ?? new Set<MatchCaller>()
    set.add(m.equals)
    out.set(m.field, set)
  }
  return out
}

/**
 * Whether the caller may ASSIGN a record — write a matched field with a
 * value that is not their own: a declared role (never `public` or `member`)
 * whose rule grants `update` on the model with neither `own` nor `match`.
 * Roles are assigned by the app's owner, never registered.
 */
function mayAssign(entity: EntityDeclaration, auth: AuthDeclaration | undefined, caller: CallerRoles): boolean {
  if (!caller.principal) return false
  return caller.roles.some((role) => roleMayAssign(entity, auth, role))
}

/** Whether `role` (a declared role, never `public` or `member`) holds `update` on the model with neither `own` nor `match`. */
function roleMayAssign(entity: EntityDeclaration, auth: AuthDeclaration | undefined, role: string): boolean {
  if (role === 'public' || role === 'member') return false
  return (rulesOf(entity, auth) ?? []).some((r) => {
    if (r.subject.trim() !== role || r.match !== undefined) return false
    const { verbs, own } = parseRule(r.rule)
    return !own && verbs.includes('update')
  })
}

/**
 * The declared roles that may CREATE records of `entity` but may not ASSIGN
 * them, with the matched fields they cannot set to another person's value.
 *
 * By design (definitions §access, "Who may set a matched field"): assigning a
 * record to someone else takes a role with `update` on the model without
 * `own` or `match`. A role granted only `create` is refused (403) every create
 * that fills a matched field with another person's value — usually every
 * create it was given the right for, as staff create records FOR someone.
 * `public` and `member` are not listed: they file their own records.
 */
export function rolesThatCannotAssign(entity: EntityDeclaration, auth: AuthDeclaration | undefined): { role: string; fields: string[] }[] {
  const fields = [...matchedFields(entity, auth).keys()]
  if (fields.length === 0) return []
  const creators = new Set<string>()
  for (const r of rulesOf(entity, auth) ?? []) {
    const subject = r.subject.trim()
    if (subject === 'public' || subject === 'member') continue
    if (parseRule(r.rule).verbs.includes('create')) creators.add(subject)
  }
  return [...creators].filter((role) => !roleMayAssign(entity, auth, role)).map((role) => ({ role, fields }))
}

/** The page a list answers when it is not asked for a `limit`, and the most it answers when asked (data-protocol §5.1). */
export const DEFAULT_PAGE = 100
export const MAX_PAGE = 500

interface Stored {
  record: Row
  readonly owner: string | undefined
}

export interface Caller {
  readonly principal: Principal | undefined
}

export interface ListAnswer {
  readonly data: Row[]
  readonly meta: {
    readonly total: number
    readonly scope: Scope
    readonly timestamp: string
    /** The page size applied: the asked `limit` clamped to 1–{@link MAX_PAGE}, else {@link DEFAULT_PAGE}. */
    readonly limit: number
    readonly offset: number
    /** No `limit` was asked and the default page left rows out. */
    readonly truncated?: true
  }
}

export interface AggregateAnswer {
  readonly data: AggregateResult
  readonly meta: { readonly scope: Scope; readonly timestamp: string }
}

/** The data the request is about: which collection, under which declaration, for whom. */
export interface Target {
  readonly entity: EntityDeclaration
  readonly auth: AuthDeclaration | undefined
  readonly caller: Caller
}

/** Where a {@link RecordStore} reads the app's declarations, when not from an app folder. */
export interface RecordStoreOptions {
  /** The entity declarations (`entityDeclarationsOf`); default: `<root>/app/definitions/entities.json`, read on every call. */
  readonly entities?: readonly EntityDeclaration[] | (() => readonly EntityDeclaration[])
  /** A collection's seed rows; default: `readSeed(root, typeId)`, or none without a root. */
  readonly seed?: (typeId: string) => readonly Record<string, unknown>[]
  /**
   * Whether `caller` may point a relation at record `id` of `targetTypeId`;
   * default: the target exists here and the caller's `view` reach covers it.
   */
  readonly relationReadable?: (targetTypeId: string, id: string, caller: Caller) => boolean
  /** Refuse every write the caller could make with `403 READ_ONLY` (after every other refusal). */
  readonly readOnly?: boolean
  /** The roles the development user carries; default: every role auth.json declares. */
  readonly devRoles?: readonly string[]
}

/**
 * `data` without a group smaller than `minGroup`, and — when a filter
 * narrowed it — with no number at all when the whole answer is: a group of
 * one is one person's answer.
 */
function withMinGroup(data: AggregateResult, minGroup: number, filtered: boolean, complement = 0): AggregateResult {
  if (minGroup <= 1) return data
  let out: AggregateResult = data
  if (data.groups) {
    const kept = data.groups.filter((g) => g.count >= minGroup)
    out = { ...data, groups: kept }
    // A total that still counts a left-out group gives it away (total minus
    // the groups shown): recount the total from the groups that are kept.
    if (kept.length < data.groups.length) out = { ...out, ...totalOf(kept, data.fn) }
  }
  // A narrowed answer, or what it leaves out (the whole minus it), smaller
  // than minGroup is one person's answer: no number at all.
  const tooSmall = (n: number): boolean => n > 0 && n < minGroup
  if (filtered && (out.count < minGroup || tooSmall(complement))) {
    return { ...out, value: null, count: 0, ...(out.groups ? { groups: [] } : {}) }
  }
  return out
}

/**
 * THE OVERALL TOTAL OF AN `aggregate`-ONLY CALLER (`minGroup` above 1).
 *
 * A grouped answer leaves out every group smaller than `minGroup` and
 * recounts its own total from the groups it keeps. An ungrouped total over
 * the same rows would still count the left-out groups, and the two answers
 * subtract to the one small group. So the ungrouped total is WITHHELD (no value,
 * no count) when the rows it covers number fewer than `minGroup`, or when any
 * field the caller may group by would leave a group out. (A grouped answer's
 * total is ADJUSTED instead, never withheld: it is exactly the sum of what it shows.)
 */
function withUngroupedTotal(data: AggregateResult, rows: readonly Row[], scope: AggregateScope): AggregateResult {
  const withheld = { ...data, value: null, count: 0 }
  if (data.count < scope.minGroup) return withheld
  for (const name of scope.fields) {
    const groups = aggregateGrouped(rows, 'count', undefined, name).groups ?? []
    if (groups.some((g) => g.count < scope.minGroup)) return withheld
  }
  return data
}

/** The total of the kept groups: count, sum or count-weighted average. */
function totalOf(groups: readonly { value: number | null; count: number }[], fn: AggregateResult['fn']): { value: number | null; count: number } {
  const count = groups.reduce((n, g) => n + g.count, 0)
  if (fn === 'count') return { value: count, count }
  if (fn === 'sum') return { value: groups.reduce((n, g) => n + (g.value ?? 0), 0), count }
  if (count === 0) return { value: null, count }
  return { value: groups.reduce((n, g) => n + (g.value ?? 0) * g.count, 0) / count, count }
}

export class RecordStore {
  private readonly collections = new Map<string, Map<string, Stored>>()

  /**
   * `root`: the app folder the declarations and seeds are read from, or
   * `undefined` when `options.entities` hands them over (a host with no disk).
   */
  constructor(
    private readonly root: string | undefined,
    private readonly devUser: Principal,
    private readonly options: RecordStoreOptions = {}
  ) {
    if (root === undefined && options.entities === undefined) {
      throw new Error('RecordStore: give the app folder (root) or the entity declarations (options.entities)')
    }
  }

  /** The app's entity declarations, from the options or the app folder. */
  private entities(): readonly EntityDeclaration[] {
    const given = this.options.entities
    if (given !== undefined) return typeof given === 'function' ? given() : given
    return readEntities(this.root as string)
  }

  private seedOf(typeId: string): readonly Record<string, unknown>[] {
    if (this.options.seed) return this.options.seed(typeId)
    return this.root === undefined ? [] : readSeed(this.root, typeId)
  }

  /** Under `readOnly`, the refusal of a write the caller was otherwise allowed to make. */
  private refuseIfReadOnly(): void {
    if (this.options.readOnly) {
      throw new HostError(403, 'READ_ONLY', 'These records are served read-only: they can be read but not changed.')
    }
  }

  reset(): void {
    this.collections.clear()
  }

  private collection(entity: EntityDeclaration): Map<string, Stored> {
    let rows = this.collections.get(entity.typeId)
    if (rows) return rows
    rows = new Map()
    const now = new Date().toISOString()
    const ownerField = ownerFieldOf(entity)
    for (const seed of this.seedOf(entity.typeId)) {
      const id = typeof seed.id === 'string' || typeof seed.id === 'number' ? String(seed.id) : randomUUID()
      const declaredOwner = ownerField ? seed[ownerField] : undefined
      rows.set(id, {
        record: {
          ...seed,
          id,
          entityType: entity.typeId,
          createdAt: typeof seed.createdAt === 'string' ? seed.createdAt : now,
          updatedAt: typeof seed.updatedAt === 'string' ? seed.updatedAt : now,
        },
        // Seed rows belong to the development user unless they name an owner.
        owner: typeof declaredOwner === 'string' && declaredOwner ? declaredOwner : this.devUser.id,
      })
    }
    this.collections.set(entity.typeId, rows)
    return rows
  }

  /** The roles the caller carries: the development user every declared role, anyone else none. */
  private rolesOf({ auth, caller }: Target): readonly string[] {
    return caller.principal?.id === this.devUser.id ? (this.options.devRoles ?? auth?.access.roles ?? []) : []
  }

  /** What the caller may do here; refuses a caller the app does not let in at all. */
  private access(target: Target): Grants {
    const { entity, auth, caller } = target
    if (auth?.required && !caller.principal) {
      throw new HostError(401, 'SIGN_IN_REQUIRED', 'Sign in to use this app.')
    }
    return grantsOf(entity, auth, { principal: caller.principal, roles: this.rolesOf(target) })
  }

  /** The grant of `verb`, refusing when it reaches nothing. */
  private allow(target: Target, verb: Verb, access = this.access(target)): AccessGrant {
    const grant = access[verb]
    if (grant.all || grant.limits.length > 0) return grant
    const name = target.entity.displayName ?? target.entity.typeId
    if (!target.caller.principal) throw new HostError(401, 'SIGN_IN_REQUIRED', `Sign in to use ${name} records.`)
    throw new HostError(403, 'FORBIDDEN', `You may not ${verb} ${name} records.`)
  }

  /**
   * The rows within `reach`, after `filter`, IN FILE ORDER: the seed's order,
   * then records in the order they were created. An update keeps a record
   * where it is. Newest-change-first reversed every seeded list (a menu, a
   * timeline) the moment it was served, and a list's order is the source's
   * `query.sort` to state, not the host's to invent.
   */
  private rows(target: Target, grant: AccessGrant, params: URLSearchParams): Row[] {
    let filter: Filter | undefined
    try {
      filter = parseFilter(params.get('filter'))
    } catch {
      throw new HostError(400, 'INVALID_QUERY', 'filter must be a JSON filter object.')
    }
    const rows = [...this.collection(target.entity).values()]
      .filter((s) => reaches(grant, s, target.caller.principal))
      .map((s) => s.record)
    const filtered = filter ? rows.filter((r) => matches(r, filter)) : rows
    // `search`: every word in some text field of the record (data-protocol §5.1, proposed).
    const words = searchWords(params.get('search'))
    return words.length > 0 ? filtered.filter((r) => matchesSearch(r, words)) : filtered
  }

  list(target: Target, params: URLSearchParams): ListAnswer {
    const grant = this.allow(target, 'list')
    const rows = this.rows(target, grant, params)
    const sort = parseSort(params.get('sort'))
    const ordered = sort.length > 0 ? sortRows(rows, sort) : rows
    const asked = params.get('limit')
    const limitRaw = Number(asked ?? DEFAULT_PAGE)
    const offsetRaw = Number(params.get('offset') ?? '0')
    const limit = asked !== null && Number.isFinite(limitRaw) ? Math.min(MAX_PAGE, Math.max(1, Math.trunc(limitRaw))) : DEFAULT_PAGE
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0
    const data = ordered.slice(offset, offset + limit)
    return {
      data,
      meta: {
        total: ordered.length,
        scope: grant.all ? 'project' : 'owner',
        timestamp: new Date().toISOString(),
        limit,
        offset,
        // The default page cut rows nobody asked to leave out: say so.
        ...(asked === null && ordered.length > offset + data.length ? { truncated: true } : {}),
      },
    }
  }

  /**
   * `/count` (`plainCount`) or `/aggregate?fn&field`, over the rows `list`
   * reaches. A caller whose only grant is `count` gets the plain, unfiltered
   * count over every row and nothing more: a filter or a sum would read field
   * values out of rows they may not list, one number at a time.
   */
  aggregate(target: Target, params: URLSearchParams, plainCount: boolean): AggregateAnswer {
    const fn = plainCount ? 'count' : params.get('fn')
    if (fn !== 'count' && fn !== 'sum' && fn !== 'avg') {
      throw new HostError(400, 'INVALID_QUERY', 'fn must be count, sum or avg.')
    }
    const field = plainCount ? undefined : (params.get('field') ?? undefined)
    const groupBy = plainCount ? undefined : (params.get('groupBy') ?? undefined) || undefined
    if (fn !== 'count' && !field) throw new HostError(400, 'INVALID_QUERY', `${fn} needs a field.`)
    const access = this.access(target)
    const narrowed = params.get('filter') !== null || searchWords(params.get('search')).length > 0
    const answer = (grant: AccessGrant, data: AggregateResult): AggregateAnswer => ({
      data,
      meta: { scope: grant.all ? 'project' : 'owner', timestamp: new Date().toISOString() },
    })
    // A caller who may list every row may count them any way; a `count`
    // grant answers the plain total and nothing narrower.
    if (access.list.all || (plainCount && !narrowed && access.count.all)) {
      return answer(ALL, aggregateGrouped(this.rows(target, ALL, params), fn, field, groupBy))
    }
    if (!access.aggregate.all) {
      const grant = this.allow(target, 'list', access)
      return answer(grant, aggregateGrouped(this.rows(target, grant, params), fn, field, groupBy))
    }
    // An `aggregate` grant reaches every row for a number, never for a row —
    // and counts only by the fields its rule lists.
    const scope = aggregateScopeOf(target.entity, target.auth, { principal: target.caller.principal, roles: this.rolesOf(target) })
    this.guardAggregate(target, params, scope, field, groupBy)
    const rows = this.rows(target, ALL, params)
    const data = aggregateGrouped(rows, fn, field, groupBy)
    const filtered = params.get('filter') !== null
    let complement = 0
    if (filtered && scope.minGroup > 1) {
      const whole = new URLSearchParams(params)
      whole.delete('filter')
      complement = this.rows(target, ALL, whole).length - rows.length
    }
    let out = withMinGroup(data, scope.minGroup, filtered, complement)
    if (scope.minGroup > 1 && !groupBy) out = withUngroupedTotal(out, rows, scope)
    return answer(ALL, out)
  }

  /** Refuse, `403`, an aggregate an `aggregate`-only caller may not ask: a field outside its scope, or a search. */
  private guardAggregate(target: Target, params: URLSearchParams, scope: AggregateScope, field: string | undefined, groupBy: string | undefined): void {
    const name = target.entity.displayName ?? target.entity.typeId
    const refuse = (message: string): never => {
      throw new HostError(403, 'FORBIDDEN', `${message} — ${name} records may be counted only by ${
        scope.fields.size > 0 ? [...scope.fields].join(', ') : 'nothing (the access rule lists no aggregate.fields)'
      }.`)
    }
    if (searchWords(params.get('search')).length > 0) refuse('search is not allowed on a count')
    if (groupBy !== undefined && !scope.fields.has(groupBy)) refuse(`groupBy ${groupBy} is not allowed`)
    if (field !== undefined && !scope.fields.has(field)) refuse(`field ${field} is not allowed`)
    let filter: Filter | undefined
    try {
      filter = parseFilter(params.get('filter'))
    } catch {
      throw new HostError(400, 'INVALID_QUERY', 'filter must be a JSON filter object.')
    }
    for (const f of filter ? filterFields(filter) : []) {
      if (!scope.fields.has(f)) refuse(`filter on ${f} is not allowed`)
    }
    // A filter, even a single `eq`, splits the rows two ways; two answers subtract to a group smaller
    // than minGroup (also with groupBy: unfiltered group minus filtered group). Under minGroup an
    // aggregate-only caller asks groupBy only: small groups suppressed, the total recounted.
    if (filter && scope.minGroup > 1) {
      refuse("filters are not allowed here (minGroup applies) — ask groupBy on a listed field instead")
    }
  }

  private find(target: Target, verb: Verb, id: string): Stored {
    const grant = this.allow(target, verb)
    const stored = this.collection(target.entity).get(id)
    if (!stored || !reaches(grant, stored, target.caller.principal)) {
      throw new HostError(404, 'NOT_FOUND', `No ${target.entity.typeId} record "${id}".`)
    }
    return stored
  }

  read(target: Target, id: string): Row {
    return this.find(target, 'view', id).record
  }

  /**
   * RELATIONS POINT AT A RECORD THE CALLER CAN READ. The target exists and the
   * caller's `view` reach covers it — an owner-scoped target is therefore one
   * of the caller's own: a member could attach a courier note to another
   * account's order (201).
   */
  private relationReadable(target: Target): (targetTypeId: string, id: string) => boolean {
    const own = this.options.relationReadable
    if (own) return (targetTypeId, id) => own(targetTypeId, id, target.caller)
    return (targetTypeId, id) => {
      const entity = this.entities().find((e) => e.typeId === targetTypeId)
      if (!entity) return false
      try {
        this.find({ ...target, entity }, 'view', id)
        return true
      } catch {
        return false
      }
    }
  }

  /**
   * UNIQUE KEYS. An entity's `unique` lists field-name sets no two records may
   * share (`[["owner", "sessionId"]]`: one reply per person and session). A
   * write that would make a second is refused with 409 `CONFLICT`. A key any
   * of whose fields the record leaves empty constrains nothing.
   */
  private checkUnique(entity: EntityDeclaration, record: Row, owner: string | undefined, selfId?: string): void {
    for (const key of entity.unique ?? []) {
      const valueOf = (r: Row, o: string | undefined, f: string): unknown =>
        r[f] !== undefined ? r[f] : f === ownerFieldOf(entity) ? o : undefined
      const mine = key.map((f) => valueOf(record, owner, f))
      if (mine.some((v) => v === undefined || v === null || v === '')) continue
      for (const [id, other] of this.collection(entity)) {
        if (id === selfId) continue
        if (key.every((f, i) => valueOf(other.record, other.owner, f) === mine[i])) {
          // Each field of the key in the `<field>: <reason>` form a refusal
          // names its fields in (data-protocol §4.2): the form marks them.
          throw new HostError(
            409,
            'CONFLICT',
            key.map((f) => `${f}: another ${entity.typeId} record already has this ${key.length > 1 ? `${key.join(' and ')}` : 'value'}`).join('; ')
          )
        }
      }
    }
  }

  /**
   * WHO MAY SET A MATCHED FIELD (definitions, `access` `match`). The field a
   * `match` names decides who reads the record, so a client may write it only
   * with its own value (its e-mail, its id) or leave it empty; any other
   * value assigns the record to someone else, which only a role managing
   * every record of the model may do. Anyone else is refused 403 — never
   * silently rewritten — so a visitor cannot hand a record to a stranger or
   * read another's by claiming their address.
   */
  private guardMatchFields(target: Target, body: Record<string, unknown>): void {
    const fields = matchedFields(target.entity, target.auth)
    if (fields.size === 0) return
    let assign: boolean | undefined
    for (const [field, callers] of fields) {
      if (!(field in body)) continue
      const value = body[field]
      if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) continue
      if ([...callers].some((c) => matchesCaller(value, target.caller.principal, c))) continue
      assign ??= mayAssign(target.entity, target.auth, { principal: target.caller.principal, roles: this.rolesOf(target) })
      if (assign) continue
      const name = target.entity.displayName ?? target.entity.typeId
      if (!target.caller.principal) throw new HostError(401, 'SIGN_IN_REQUIRED', `${field}: sign in to set this field of ${name} records`)
      throw new HostError(403, 'FORBIDDEN', `${field}: only staff may assign a ${name} record to someone else`)
    }
  }

  create(target: Target, body: Record<string, unknown>): Row {
    const { entity, caller } = target
    this.allow(target, 'create')
    this.refuseIfReadOnly()
    this.guardMatchFields(target, body)
    const now = new Date().toISOString()
    const fields = prepared(entity, body, 'create', caller, now, this.relationReadable(target))
    const id = randomUUID()
    const record: Row = { ...fields, id, entityType: entity.typeId, createdAt: now, updatedAt: now }
    this.checkUnique(entity, record, caller.principal?.id)
    this.collection(entity).set(id, { record, owner: caller.principal?.id })
    return record
  }

  update(target: Target, id: string, body: Record<string, unknown>): Row {
    const stored = this.find(target, 'update', id)
    this.refuseIfReadOnly()
    this.guardMatchFields(target, body)
    const now = new Date().toISOString()
    const fields = prepared(target.entity, body, 'update', target.caller, now, this.relationReadable(target))
    this.checkUnique(target.entity, { ...stored.record, ...fields }, stored.owner, id)
    stored.record = {
      ...stored.record,
      ...fields,
      id,
      entityType: target.entity.typeId,
      updatedAt: now,
    }
    return stored.record
  }

  remove(target: Target, id: string): void {
    this.find(target, 'delete', id)
    this.refuseIfReadOnly()
    this.collection(target.entity).delete(id)
  }
}
