/**
 * Data-Bound Surface Renderer
 *
 * Wrapper component that resolves dataSources, state, and {{expression}} props
 * before passing concrete values to the existing SurfaceRenderer.
 *
 * Architecture (post-refactor):
 *   Surface JSON (dataSources + state + {{expr}} in props)
 *     -> DataBoundSurfaceRenderer
 *       -> DataCapabilityProvider (creates DataService instance)
 *         -> DataBoundInner
 *           -> useSurfaceData: maps SurfaceDataSourceDefinition → DataSourceDefinition,
 *              registers with DataService, fetches via DataService, manages React state
 *     -> SurfaceRenderer (unchanged)
 *       -> Block components (unchanged)
 *
 * Backward compatible: if no dataSources, passes through with zero overhead.
 *
 * @module @pwfabric/runtime/render/DataBoundSurfaceRenderer
 */

import * as React from 'react'
import { SurfaceRenderer } from './renderer.js'
import { executeSurfaceAction, runActionsInOrder, runBrowserAction } from './action-executor.js'
import { PAGE_CAPABILITIES, type CapabilityScope } from '../capability-modules.js'
import { isNamespacedEvent, warnLegacyEvent } from './event-names.js'
import { booleanPropsOf, boundFromOf, literalPropsOf, resolveBlockExpressions, rowScopeOf, stateSeedsOf, type RowScope } from './resolve-expressions.js'
import { useDynamicBlocks } from './dynamic-artifact-context.js'
import { readableUrl, urlSchemeOf, type LinkHref } from './links.js'
import { endpointMissingPathValue, resolveEndpoint, withAggregateFilter } from './endpoint.js'
import { queryAsksForNothing, resolveQueryState } from './query-state.js'
import { oneRecordQuery, readsOneRecord, recordIdOf } from './record-id.js'
import { sourceCycle, sourceDeps, warnSourceCycle } from './source-deps.js'
import { dataSourceCacheKey, type SurfaceDataCache } from './data-cache.js'
import { DataCapabilityProvider, useDataService } from '../data/DataCapabilityProvider.js'
import type {
  DataBoundSurfaceRendererProps,
  SurfaceDataSourceDefinition,
  SurfaceAction,
  RuntimeBehavior,
  WriteAction,
  DownloadAction,
  CapabilityRunAction,
  AuthAction,
  SurfaceAuthHost,
  SurfaceAuthState,
} from './data-binding-types.js'
import type {
  SurfaceEvent,
  SurfaceRendererProps,
  RenderableSurface,
  BlockInteractionMode,
} from './types.js'
import type { Block } from '@pwfabric/core'
import type { DataPageInfo, DataSourceDefinition } from '../data/types.js'
import { createEntityDataSource } from '../entity/entity-datasource.js'
import { entityKeyFor } from '../entity/entity-key.js'
import { isFileDownloader, safeFileName, saveBlob } from '../connectors/file-download.js'
import { aggregateThrough } from '../entity/aggregate.js'
import { SurfaceCapabilityScopeContext, SurfaceDataContext, SurfaceLinkHrefContext } from './surface-data-context.js'
import { clockHelpers } from '../binding/expression.js'
import { sameValue } from './same-value.js'
import { isWhenTrueEvent, normalizeEventName, whenTrueActionAllowed } from '@pwfabric/contracts'
import { createSourceWriter } from './source-writer.js'
import { resolveAfterWrite, resolveValueIn } from './resolve-expressions.js'
import { writeWasCancelled } from '../connectors/upload-options.js'
import { writeFailureDetail, writeFailureFields, writeFailureReason } from '../forms/form-write-target.js'
import type { EntityFacade } from '../entity/facade.js'
import type { EntityAggregate, EntityFilter, EntityQuery, EntityTypeId } from '../entity/types.js'
import type { SurfaceConnectionsValue } from '../connectors/types.js'
import { applyBlockProps, PLATFORM_PERSISTENCE_CAPABILITY_ID, type BlockActionOutcome, type DynamicBlockDescriptor } from '@pwfabric/contracts'
import { REFUSED, SurfacePerformContext, type SurfacePerform } from './surface-perform-context.js'
import { isCapability } from '../capability/type-mapping.js'
import { writeOnlySourceIds } from './write-only-sources.js'
import { failureCodeOf, sourceFailureReason, type SourceFailureCode, type SourceFailureReason } from './source-failure.js'
import { applyEntityQuery } from '../entity/apply-query.js'
import { documentAddress, type SurfaceAddress } from './address.js'
import { useNotFoundReport, useUrlStateSync, withRecordFrameHeld } from './address-sync.js'
import { stateValueAfter, useSessionStateSync, type SurfaceSessionState } from './session-state.js'
import { useAppMessages } from './app-messages.js'
import { messageHelpers, messageOf, readsMessages } from './messages.js'
import { recordIdText, writePathProblem } from '../data/manager.js'

// ============================================================
// extract dataSources + initialState from persistence config
// ============================================================

/**
 * consolidated these two seeds under the platform/persistence
 * capability config. DataBoundSurfaceRenderer is the sole consumer.
 */
function extractPersistenceSeeds(surface: {
  readonly capabilities?: RenderableSurface['capabilities']
}): {
  dataSources: readonly SurfaceDataSourceDefinition[] | undefined
  initialState: Readonly<Record<string, unknown>> | undefined
  behaviors: readonly RuntimeBehavior[] | undefined
  urlState: readonly string[] | undefined
  sessionState: readonly string[] | undefined
} {
  const binding = surface.capabilities?.find(
    (c) => isCapability(c, PLATFORM_PERSISTENCE_CAPABILITY_ID)
  )
  const cfg = binding?.config as
    | {
        dataSources?: readonly SurfaceDataSourceDefinition[]
        initialState?: Readonly<Record<string, unknown>>
        behaviors?: readonly RuntimeBehavior[]
        urlState?: readonly string[]
        sessionState?: readonly string[]
        visitorState?: readonly string[]
      }
    | undefined
  // The keys whose value came from the visitor (the address, the session):
  // their text is a value, never an expression (see derivedSeedsOf).
  if (cfg?.initialState && Array.isArray(cfg.visitorState)) {
    VISITOR_KEYS.set(cfg.initialState, new Set(cfg.visitorState.filter((k): k is string => typeof k === 'string')))
  }
  return {
    dataSources: cfg?.dataSources,
    initialState: cfg?.initialState,
    // Declared behaviors (shipped by a pattern / authored in JSON). The
    // renderer merges these with host-provided behaviors (the host's store) so a pack
    // can carry its own controls without the host knowing about them.
    behaviors: cfg?.behaviors,
    // State keys that live in the page's address (render/address-sync.ts).
    urlState: Array.isArray(cfg?.urlState) ? cfg.urlState.filter((k): k is string => typeof k === 'string' && k !== '') : undefined,
    // State keys that live in the visitor's session (render/session-state.ts).
    sessionState: Array.isArray(cfg?.sessionState) ? cfg.sessionState.filter((k): k is string => typeof k === 'string' && k !== '') : undefined,
  }
}

/**
 * The `initialState` entries whose value carries an expression — seeds
 * derived from the page's data (data-protocol §1.1), by key.
 */
function derivedSeedsOf(initialState: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  // A value the visitor brought (an address `?q={{me.email}}`, a stored
  // session) is text: evaluated, it was second-order expression injection.
  const visitor = initialState ? VISITOR_KEYS.get(initialState) : undefined
  for (const [key, value] of Object.entries(initialState ?? {})) {
    if (visitor?.has(key)) continue
    if (carriesExpression(value)) out[key] = value
  }
  return out
}

/** Per `initialState` object (as the persistence config carries it), the keys a runner seeded from the visitor (`visitorState`). */
const VISITOR_KEYS = new WeakMap<object, ReadonlySet<string>>()

function carriesExpression(value: unknown): boolean {
  if (typeof value === 'string') return /\{\{.+?\}\}/.test(value)
  if (Array.isArray(value)) return value.some(carriesExpression)
  if (value && typeof value === 'object') return Object.values(value as Record<string, unknown>).some(carriesExpression)
  return false
}

/**
 * A source's `fallback`, as the source's query would have cut it (see
 * source-failure: bound only when nothing is connected to serve the source).
 * A list is filtered, sorted and paged like live rows, so a detail page
 * filtering `id eq <x>` shows that record or none — never the first sample.
 * Anything else (an aggregate's `{ value }`) is bound as written.
 */
function fallbackRows(fallback: unknown, query: EntityQuery | undefined): unknown {
  if (!query || !Array.isArray(fallback)) return fallback
  const rows = fallback as Record<string, unknown>[]
  const fields = new Set<string>()
  for (const row of rows) if (row && typeof row === 'object') for (const k of Object.keys(row)) fields.add(k)
  const filter = query.filter ? fieldFilterOf(query.filter, fields) : undefined
  const { filter: _all, ...rest } = query
  return applyEntityQuery(rows, filter ? { ...rest, filter } : rest).items
}

/**
 * ONLY A FILTER ON A ROW FIELD CUTS SAMPLE ROWS.
 *
 * A connector reads some of its request from the filter — an API's `top`, a
 * drive's `path`, a sheet's `sheet` and `address` are parameters, not
 * fields — so applied to the fallback rows, which have no such member, those
 * conditions matched nothing and the demo drew an empty panel. A condition
 * whose field (its first segment) no sample row has is dropped here; `and` /
 * `or` children are kept as they are judged.
 */
function fieldFilterOf(filter: EntityFilter, fields: ReadonlySet<string>): EntityFilter {
  const node = filter as unknown as Record<string, unknown>
  const out: Record<string, unknown> = { ...node }
  if (typeof node.field === 'string' && node.field !== '' && !fields.has(node.field.split('.')[0] as string)) {
    delete out.field
    delete out.operator
    delete out.value
  }
  const keep = (list: unknown): unknown[] =>
    (Array.isArray(list) ? list : [])
      .filter((c): c is object => Boolean(c) && typeof c === 'object')
      .map((c) => fieldFilterOf(c as EntityFilter, fields))
  if (Array.isArray(node.and)) out.and = keep(node.and)
  if (Array.isArray(node.or)) out.or = keep(node.or)
  return out as unknown as EntityFilter
}

/**
 * A surface whose ONLY dynamic behaviour is writing (platform/entities
 * formBindings, no persistence dataSources) still needs the full data-bound
 * path: the form→entity bridge dispatches statusKeys through setState and the
 * success/error UI hangs off `visibleWhen: "{{state.x}}"` — both live in
 * DataBoundInner's state machinery. Before this check, such a surface fell
 * into the zero-overhead passthrough where visibleWhen was never evaluated
 * and, worse, submits were silently lost (proven live against a real
 * list API: two submits on a formBindings-only page never reached the
 * connector; adding any read source made the identical form work).
 */
function hasEntityFormBindings(surface: {
  readonly capabilities?: RenderableSurface['capabilities']
}): boolean {
  const entityCap = surface.capabilities?.find((c) => isCapability(c, 'platform/entities'))
  const formBindings = (entityCap?.config as { formBindings?: readonly unknown[] } | undefined)
    ?.formBindings
  return Array.isArray(formBindings) && formBindings.length > 0
}

/**
 * The actions a block's `action` prop names, in order.
 *
 * One action or a list of them (`[setState step, setState stepError '']`) —
 * a wizard's "Next" has to move the step AND clear the previous step's error
 * in one click. Anything that is not a surface action (a form's `action` is
 * its submit URL string) names none.
 */
export function blockActionsOf(value: unknown): readonly SurfaceAction[] {
  if (Array.isArray(value)) return value.filter(isSurfaceAction)
  return isSurfaceAction(value) ? [value] : []
}

/**
 * THE IDENTITY THE PAGE READS when the host gives none: nobody signed in, no
 * way in. `{{__auth.signedIn}}` is then false rather than unresolved, in an
 * editor preview as on a published page without sign-in.
 */
const SIGNED_OUT: SurfaceAuthState = Object.freeze({
  signedIn: false,
  user: null,
  methods: Object.freeze([]) as readonly string[],
  registration: 'closed',
  error: null,
})

const AUTH_ACTION_TYPES: ReadonlySet<string> = new Set(['auth:signIn', 'auth:register', 'auth:signOut'])

/** An `auth:*` action (data-binding-types `AuthAction`) — the host's to perform, never the runtime's. */
export function isAuthAction(value: unknown): value is AuthAction {
  if (!value || typeof value !== 'object') return false
  const obj = value as Record<string, unknown>
  if (typeof obj.type !== 'string' || !AUTH_ACTION_TYPES.has(obj.type)) return false
  return obj.method === undefined || typeof obj.method === 'string'
}

/**
 * Hand an `auth:*` action to the host, with the values of the form whose
 * submit fired it. Without a host that acts on it, it does nothing — said
 * once in the console, so a dead "Sign in" is findable.
 */
function performAuthAction(
  auth: SurfaceAuthHost | undefined,
  action: AuthAction,
  values: Readonly<Record<string, unknown>> | undefined
): void {
  if (!auth?.onAction) {
    console.warn(`[surface] "${action.type}" needs a host that signs visitors in; this one does not`)
    return
  }
  auth.onAction(action, values ? { values } : {})
}

/** The field values a form's submit event carries (`payload.values`), or undefined. */
function eventValues(event: SurfaceEvent): Readonly<Record<string, unknown>> | undefined {
  const values = (event.payload as { values?: unknown } | undefined)?.values
  return values && typeof values === 'object' && !Array.isArray(values)
    ? (values as Readonly<Record<string, unknown>>)
    : undefined
}

/**
 * Does any block carry an expression at all? Only the data-bound path
 * resolves one: a page with no capability drew `Today {{today()}}` as written.
 * (Reading the identity or the app's words were two cases of it.)
 */
function blockTreeHasExpression(blocks: readonly Block[] | undefined): boolean {
  if (!blocks || blocks.length === 0) return false
  return /\{\{/.test(JSON.stringify(blocks))
}

function blockTreeHasAction(blocks: readonly Block[] | undefined): boolean {
  if (!blocks) return false
  for (const block of blocks) {
    if (blockActionsOf(block.props?.action).length > 0) return true
    if (blockTreeHasAction(block.children)) return true
  }
  return false
}

/**
 * Does any block carry a condition or a repeat the renderer has to evaluate?
 *
 * `visibleWhen`/`if` and `repeat` are resolved ONLY on the data-bound path.
 * A static page — no source, no state, no action — takes this path too: on
 * the passthrough a condition would never be read, so the shell's empty
 * brand logo would draw as "⊟ <name> logo", and a thank-you gated on
 * `{{state.submitted}}` would show before anything was submitted.
 * An empty condition string is no condition, as in resolveBlock.
 */
function blockTreeHasCondition(blocks: readonly Block[] | undefined): boolean {
  if (!blocks) return false
  for (const block of blocks) {
    const b = block as { visibleWhen?: unknown; if?: unknown; repeat?: unknown }
    for (const expr of [b.visibleWhen, b.if, b.repeat]) {
      if (typeof expr === 'string' && expr.trim()) return true
    }
    if (blockTreeHasCondition(block.children)) return true
  }
  return false
}

/**
 * Does this surface need the data-bound path — state, expression resolution,
 * the action dispatcher — or can it go straight to SurfaceRenderer?
 *
 * ONE ANSWER FOR EVERY HOST. The renderer's own passthrough check and embed's
 * `needsDataBoundRenderer` used to disagree: embed counted `initialState`, the
 * renderer did not. So a wizard page carrying nothing but `initialState` and
 * buttons with `action` props reached the renderer, fell into the passthrough,
 * and there `visibleWhen` was never evaluated, `repeat` never expanded and no
 * `action` was ever dispatched — the buttons were dead. A block `action` alone
 * needs the path too: it is dispatched nowhere else. So does a block
 * `visibleWhen`/`if`/`repeat` (see blockTreeHasCondition).
 *
 * Host-provided behaviors are a prop, not part of the surface, and are
 * checked by the renderer on top of this.
 */
export function surfaceNeedsDataBinding(surface: {
  readonly blocks?: readonly Block[]
  readonly capabilities?: RenderableSurface['capabilities']
}): boolean {
  const { dataSources, initialState, behaviors } = extractPersistenceSeeds(surface)
  return (
    Boolean(dataSources && dataSources.length > 0) ||
    initialState !== undefined ||
    Boolean(behaviors && behaviors.length > 0) ||
    hasEntityFormBindings(surface) ||
    blockTreeHasAction(surface.blocks) ||
    blockTreeHasCondition(surface.blocks) ||
    blockTreeHasExpression(surface.blocks)
  )
}

// ============================================================
// TYPES
// ============================================================

/**
 * Who the visitor is, as a key: their id (`me.id`, else `me.sub`, else
 * `me.email`; an empty one names nobody), `''` signed out. Rows a poll keeps
 * after a failure belong to the person they were read as; another person, or
 * nobody, never sees them.
 */
function whoOf(me: unknown): string {
  if (me === null || me === undefined || typeof me !== 'object') return ''
  const m = me as Record<string, unknown>
  const id = [m['id'], m['sub'], m['email']].find((v) => v !== undefined && v !== null && v !== '')
  return id === undefined ? JSON.stringify(m) : String(id)
}

/**
 * Who the host says is on the page: a person, `''` for nobody (no identity
 * host included), `undefined` while its session probe has not answered.
 */
function personOn(auth: SurfaceAuthHost | undefined): string | undefined {
  if (auth?.state.pending === true) return undefined
  return auth?.state.signedIn ? `person:${whoOf(auth.state.user)}` : ''
}

/**
 * A PAGE BELONGS TO THE PERSON IT WAS DRAWN FOR. A number that changes when
 * that person leaves an open page, for another or for nobody; the data-bound
 * tree is keyed by it, so it starts anew: rows, answers on their way, page
 * state and what was typed all go in the same commit. Dropping the rows alone
 * left what had been derived from them (a seed, a value an action wrote), and
 * a source nothing else changed was never asked again. A sign-in keeps the
 * page: what was on it was nobody's.
 */
function useVisit(auth: SurfaceAuthHost | undefined): number {
  const person = personOn(auth)
  const [seen, setSeen] = React.useState({ person, visit: 0 })
  if (person === undefined || person === seen.person) return seen.visit
  const next = { person, visit: seen.person ? seen.visit + 1 : seen.visit }
  // During render: no frame of the next person is committed with the last one's rows.
  setSeen(next)
  return next.visit
}

/**
 * A failure that may pass on its own: the network or a timeout, a 408, a 429,
 * a 5xx. Only then does a poll keep the rows it had. A 401, a 403, a 404, a
 * 410 (access revoked, the record gone) and anything else clear them: kept,
 * they showed what the visitor may no longer see.
 */
function isTransientFailure(code: SourceFailureCode): boolean {
  return code === 'network' || code === 408 || code === 429 || (typeof code === 'number' && code >= 500)
}

interface SourceData {
  readonly data: unknown
  readonly loading: boolean
  /** The internal detail of the last failure (logged, never bound as written). */
  readonly error: string | null
  /** Why the last fetch failed — `__errorCodes.<id>`; null when it did not. */
  readonly errorCode?: SourceFailureCode | null
  /** HTTP status of the last answer; null for a network failure or a non-HTTP kind. */
  readonly status?: number | null
  /** The envelope `returns` unwrapped the list from (`total`, `skip`, `limit` …). */
  readonly meta?: Readonly<Record<string, unknown>> | null
  /** How many rows matched and whether more exist past the ones bound (data-protocol §3.1). */
  readonly page?: DataPageInfo | null
  /** Who was signed in when these rows were answered (see whoOf): rows are never kept across a change of person. */
  readonly who?: string
  /** Not fetched: a required path value of the endpoint is empty. */
  readonly idle?: boolean
  /** The resolved request `data` answered (see requestKeyOf). */
  readonly key?: string
}

// ============================================================
// SURFACE → RUNTIME SOURCE MAPPING
// ============================================================

/**
 * A rest source's address for this state: `{{state.x}}` in the endpoint
 * resolved (resolveEndpoint), and — for an own-records aggregate a host
 * rewrote into a rest source — the aggregate's filter resolved the way
 * `query.filter` is and put in place of the endpoint's `filter` parameter
 * (withAggregateFilter).
 */
function restEndpointOf(
  source: SurfaceDataSourceDefinition,
  state: Readonly<Record<string, unknown>>,
  me?: unknown,
  rows?: Readonly<Record<string, unknown>>,
  caps?: CapabilityScope
): string {
  const endpoint = resolveEndpoint(source.endpoint as string, state, caps)
  const filter = source.aggregate?.filter
  if (filter === undefined) return endpoint
  return withAggregateFilter(endpoint, resolveQueryState(filter, state, me, rows, caps))
}

/**
 * Maps a JSON-safe SurfaceDataSourceDefinition to a runtime DataSourceDefinition.
 * Returns null for 'state' kind (handled locally via React state, not DataService).
 */
function mapSurfaceSourceToDefinition(
  source: SurfaceDataSourceDefinition,
  currentState: Record<string, unknown>,
  me?: unknown,
  /** The rows of the sources it reads, by id (source-deps.ts). */
  rows?: Readonly<Record<string, unknown>>,
  caps?: CapabilityScope
): DataSourceDefinition | null {
  switch (source.kind) {
    case 'static':
      return {
        id: source.id,
        kind: 'static',
        staticData: source.staticData,
        // A static source's query was dropped here, so its rows were bound
        // unsorted and unfiltered. Resolved like a rest source's.
        ...(source.query
          ? { query: resolveQueryState(source.query, currentState, me, rows, caps) as EntityQuery }
          : {}),
      }
    case 'state':
      // State sources read from React state, not managed by DataService
      return null
    case 'rest': {
      if (!source.endpoint) return null
      // `{{state.x}}` placeholders resolve against current state, each value
      // URL-encoded in a mixed endpoint — see resolveEndpoint for why.
      const endpoint = restEndpointOf(source, currentState, me, rows, caps)
      return {
        id: source.id,
        kind: 'rest' as const,
        endpoint,
        method: source.method ?? 'GET',
        ...(source.headers ? { headers: source.headers } : {}),
        // carry the identity the source names. This branch
        // copied endpoint/method/headers and stopped, so a rest source could
        // declare an identity the fetch would never see.
        ...(source.authProviderRef ? { authProviderRef: source.authProviderRef } : {}),
        // Same omission class as the line above: the source says where its
        // list is and the definition has to carry it, or `fetchRest` hands the
        // binding context a whole JSON body.
        ...(source.returns !== undefined ? { returns: source.returns } : {}),
        // The server applies the query (own records): it is sent, not re-applied.
        ...(source.serverQuery === true ? { serverQuery: true } : {}),
        // The entity branch resolves `{{state.x}}` inside the query and hands
        // it to the facade; a rest source declared the same query and lost it
        // here. Resolved the same way, applied by the data service after the
        // fetch.
        ...(source.query
          ? { query: resolveQueryState(source.query, currentState, me, rows, caps) as EntityQuery }
          : {}),
      }
    }
    default:
      return null
  }
}

// ============================================================
// useSurfaceData HOOK
// ============================================================

/**
 * Manages data source fetching, state, and auto-refresh for a data-bound surface.
 *
 * Delegates fetch mechanics to DataService via context.
 * Keeps React state management and expression resolution locally.
 */
interface SurfaceDataResult {
  expressionData: Record<string, unknown>
  surfaceState: Record<string, unknown>
  initialLoaded: boolean
  setStateValue: (key: string, value: unknown) => void
  addToStateList: (key: string, value: unknown) => void
  removeFromStateList: (key: string, index: unknown) => void
  refreshSource: (sourceId: string) => Promise<void>
  fetchAllSources: () => Promise<void>
}

/** What one fetch of one source came to. */
type FetchOutcome =
  | {
      readonly kind: 'ok'
      readonly data: unknown
      readonly status: number | null
      readonly meta: Readonly<Record<string, unknown>> | null
      readonly page?: DataPageInfo
    }
  | {
      readonly kind: 'error'
      /** The internal detail — for the console, never the page. */
      readonly message: string
      readonly code: SourceFailureCode
      readonly status: number | null
      /** Only for `unconnected`: the fallback rows, cut by the query. */
      readonly fallback?: { readonly data: unknown }
    }

/** JSON of a source DEFINITION, computed once per definition object. */
const definitionJsonCache = new WeakMap<object, string>()
let unserialisable = 0

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'undefined'
  } catch {
    // A value that cannot be serialised can never be proven unchanged.
    return `#unserialisable-${++unserialisable}`
  }
}

function definitionJson(source: SurfaceDataSourceDefinition): string {
  let json = definitionJsonCache.get(source)
  if (json === undefined) {
    json = safeJson(source)
    definitionJsonCache.set(source, json)
  }
  return json
}

/**
 * A SOURCE ONLY A SESSION CAN BE ANSWERED FOR, WHILE NOBODY IS SIGNED IN
 * (`requiresSession`, data-protocol §2.6): its answer could only be a 401, so
 * it is not asked. It settles as that refusal — no rows, `__errors.<id>`
 * "unauthenticated", `__errorCodes.<id>` 401 — and a sign-in asks it (its
 * request key changes). `signedIn` undefined: the host says nothing about who
 * is signed in (an editor, a pack gallery), and the source is asked as written.
 */
function isRefusedWithoutSession(source: SurfaceDataSourceDefinition, signedIn: SessionKnown): boolean {
  return signedIn === false && source.requiresSession === true && (source.kind === 'rest' || source.kind === 'entity')
}

/**
 * Who the host says is signed in: `true`, `false`, `'pending'` while its
 * session probe has not answered (`SurfaceAuthState.pending`), or `undefined`
 * when it says nothing.
 */
type SessionKnown = boolean | 'pending' | undefined

/**
 * A SOURCE ONLY A SESSION CAN BE ANSWERED FOR, WHILE THE HOST DOES NOT KNOW
 * YET WHO IS SIGNED IN (E-6). Asked, it would be refused before the session
 * is known; settled as unauthenticated, a signed-in visitor would read "sign
 * in" before their own data. It stays loading — no request, no refusal —
 * and its request key changes once the host knows.
 */
function awaitsSession(source: SurfaceDataSourceDefinition, signedIn: SessionKnown): boolean {
  return signedIn === 'pending' && source.requiresSession === true && (source.kind === 'rest' || source.kind === 'entity')
}

/**
 * WHAT A SOURCE SETTLES AS WITHOUT A REQUEST, decided the same way for the
 * first frame — the build's static paint and the browser's first render
 * (pwapp-format §2.5) — as for every pass after it: idle (it asks for
 * nothing), refused (it needs a session nobody has), or `undefined` (it is
 * asked). Drawn loading in the first frame and settled one effect later, an
 * idle record page painted its spinner and then redrew it as "no record".
 */
function settledWithoutRequest(
  source: SurfaceDataSourceDefinition,
  state: Readonly<Record<string, unknown>>,
  key: string,
  me: unknown,
  signedIn: SessionKnown,
  scope?: QueryScope,
  caps?: CapabilityScope
): SourceData | undefined {
  if (isIdleSource(source, state, me, scope, caps)) {
    return { data: null, loading: false, error: null, status: null, meta: null, idle: true, key }
  }
  if (isRefusedWithoutSession(source, signedIn)) {
    return {
      data: null,
      loading: false,
      error: 'not asked: it needs a session and nobody is signed in',
      errorCode: 401,
      status: null,
      meta: null,
      key,
    }
  }
  return undefined
}

/**
 * Not fetched: a REST source whose required path value is empty, or a fetched
 * source whose query asks for no record (an empty record key, query-state.ts).
 */
function isIdleSource(source: SurfaceDataSourceDefinition, state: Readonly<Record<string, unknown>>, me?: unknown, scope?: QueryScope, caps?: CapabilityScope): boolean {
  if (scope?.circular) return true
  if (source.kind === 'rest' && Boolean(source.endpoint) && endpointMissingPathValue(source.endpoint as string, state, caps)) {
    return true
  }
  // One record by id: idle when the id resolves to none (record-id.ts); its
  // `query` and `aggregate`, list members, are not read.
  if (readsOneRecord(source)) return recordIdOf(source, state, me, scope?.data, caps) === null
  // A number over the rows another source showed: over none of them, there is nothing to ask.
  if (scope && source.aggregate) return queryAsksForNothing(source.aggregate, state, false, me, scope.data, caps)
  return (
    (source.kind === 'rest' || source.kind === 'entity' || (source.kind === 'static' && scope !== undefined)) &&
    source.aggregate === undefined &&
    queryAsksForNothing(source.query, state, source.notFoundWhenEmpty === true, me, scope?.data, caps)
  )
}

/** What a source that reads other sources (source-deps.ts) can ask with. */
interface QueryScope {
  /** Every source read has settled. */
  readonly ready: boolean
  /** The rows of the sources read, by id. */
  readonly data: Readonly<Record<string, unknown>>
  /** It reads itself through a circle: it asks for nothing. */
  readonly circular?: true
}
/** Ends the request key of a source that waits for the ones it reads. */
const AWAITING_SOURCES = '|awaiting-sources'
const CIRCULAR: QueryScope = { ready: true, data: {}, circular: true }

/**
 * EVERYTHING THAT DECIDES WHAT A SOURCE FETCHES, AS ONE STRING.
 *
 * The definition itself plus whatever it reads from state, RESOLVED: the REST
 * address, the query with its `{{state.*}}` placeholders filled in, a state
 * source's value. A source is refetched when — and only when — this changes.
 *
 * Refetching every source on every `setState` would make a search box writing
 * `state.searchDraft` on each keystroke refetch the product list AND the
 * cart, flashing both loading states, and a menu toggle refetch the whole
 * page. Dependency tracking on the resolved request is exact where
 * key-name extraction is not: `{{state.a ? state.b : state.c}}` depends on `c`
 * only while `a` is false, and the resolved value knows that.
 */
function requestKeyOf(
  source: SurfaceDataSourceDefinition,
  state: Readonly<Record<string, unknown>>,
  me?: unknown,
  signedIn?: SessionKnown,
  scope?: QueryScope,
  caps?: CapabilityScope
): string {
  const def = definitionJson(source)
  if (scope && !scope.ready) return `${def}${AWAITING_SOURCES}`
  if (isIdleSource(source, state, me, scope, caps)) return `${def}|idle`
  if (isRefusedWithoutSession(source, signedIn)) return `${def}|unauthenticated`
  if (awaitsSession(source, signedIn)) return `${def}|awaiting-session`
  switch (source.kind) {
    case 'rest': {
      if (!source.endpoint) return def
      if (readsOneRecord(source)) return `${def}|${restEndpointOf(source, state, me, scope?.data, caps)}|#${recordIdOf(source, state, me, scope?.data, caps)}`
      const query = source.query ? safeJson(resolveQueryState(source.query, state, me, scope?.data, caps)) : ''
      return `${def}|${restEndpointOf(source, state, me, scope?.data, caps)}|${query}`
    }
    case 'entity': {
      if (readsOneRecord(source)) return `${def}|#${recordIdOf(source, state, me, scope?.data, caps)}`
      const query = source.query ? safeJson(resolveQueryState(source.query, state, me, scope?.data, caps)) : ''
      // The resolved aggregate too: a counter whose filter reads
      // `{{state.status}}` must ask again when the status changes.
      const aggregate = source.aggregate ? safeJson(resolveQueryState(source.aggregate, state, me, scope?.data, caps)) : ''
      return `${def}|${query}|${aggregate}`
    }
    case 'state':
      return `${def}|${safeJson(state[source.id])}`
    case 'static':
      // A query reading `{{state.x}}` re-applies when x changes.
      return source.query ? `${def}|${safeJson(resolveQueryState(source.query, state, me, scope?.data, caps))}` : def
    default:
      return def
  }
}

function useSurfaceData(
  dataSources: readonly SurfaceDataSourceDefinition[] | undefined,
  initialState: Readonly<Record<string, unknown>> | undefined,
  interactionMode: BlockInteractionMode = 'live',
  entityFacade?: EntityFacade,
  connections?: SurfaceConnectionsValue,
  dataCache?: SurfaceDataCache,
  /** Sources only a form writes to (see write-only-sources): settled, never fetched. */
  writeOnly?: ReadonlySet<string>,
  /** The app's locale, for an `initialState` expression that formats. */
  locale?: string,
  /**
   * The signed-in visitor (`me`, `null` signed out), for a query value that
   * reads it (`{{me.email}}`, query-state.ts). A sign-in or sign-out changes
   * the resolved request, so such a source is asked again.
   */
  me: unknown = null,
  /**
   * Whether the host says a visitor is signed in; `'pending'` while it does
   * not know yet; `undefined` when it says nothing (no identity host). Signed
   * out, a `requiresSession` source is not asked (isRefusedWithoutSession);
   * pending, it waits, loading (awaitsSession).
   */
  signedIn?: SessionKnown,
  /** The page this surface is; a change resets the page's state (see below). */
  pageKey?: string,
  /** The host has not said yet what the page was opened with: nothing is asked (`holdData`). */
  hold = false,
  /** The app's own capabilities, for the expressions its sources and seeds carry. */
  caps?: CapabilityScope
): SurfaceDataResult {
  const meRef = React.useRef(me)
  meRef.current = me
  const signedInRef = React.useRef(signedIn)
  signedInRef.current = signedIn
  const dataService = useDataService()
  const writeOnlyRef = React.useRef(writeOnly)
  writeOnlyRef.current = writeOnly
  const dataCacheRef = React.useRef(dataCache)
  dataCacheRef.current = dataCache

  // State store. A DERIVED seed — an `initialState` value carrying an
  // expression (`"{{dishes.length}}"`, a facet's counts) — is not a value
  // yet: it is left out here and written once the first data pass has
  // settled (see the effect after the expression context).
  const derivedSeeds = React.useMemo(() => derivedSeedsOf(initialState), [initialState])
  const seedState = (): Record<string, unknown> => {
    const plain: Record<string, unknown> = { ...initialState }
    for (const key of Object.keys(derivedSeeds)) delete plain[key]
    return plain
  }
  const [surfaceState, setSurfaceState] = React.useState<Record<string, unknown>>(seedState)

  // ADDRESS SEED APPLIED AFTER HYDRATION (data-protocol §1.1 / pwapp-format §2.5).
  //
  // `useState` is initialized only once — the hydrating render starts with the
  // build's inputs (empty params, `initialState.id = ""`). After React adopts the
  // HTML the runner calls `update({ surface })` where `surface` now carries the
  // address-seeded `initialState` (e.g. `id: "bed81691-..."`). Without this block
  // that seed never reaches `surfaceState`, the record source stays idle, and
  // `useNotFoundReport` calls `address.notFound()` → the not-found page shows.
  //
  // React "adjusting state during render" pattern: calling `setState` during
  // render (not in an effect) causes React to immediately re-render with the new
  // value and never commit the intermediate state to the DOM.
  //
  // Precondition: only apply keys that CHANGED in `initialState` AND whose
  // current value still matches what the PREVIOUS `initialState` had — meaning
  // the visitor has not yet overridden them (e.g. by typing in a form).
  // The render-time adjustment body is below, after `sourceData` is declared,
  // so that `setSourceData` is in scope when clearing stale idle entries.
  const [lastAppliedInitialState, setLastAppliedInitialState] = React.useState(initialState)

  // Source data store — seeded from the host's cache when it has yesterday's
  // rows for a source, so the first frame is not an empty table. The seed is
  // marked loading: the fetch that follows is what makes it today's.
  //
  // A STATIC source is in the receipt already, so its rows are in the FIRST
  // frame (its query applied, as the data service applies it). Bound one tick
  // later through the data service, a static list was drawn empty and then
  // filled, pushing everything under it down after the page had painted.
  //
  // A source that settles WITHOUT A REQUEST — idle, or refused for want of a
  // session — is settled in the first frame too (settledWithoutRequest): the
  // build paints what the page will show, not a spinner the first pass
  // replaces with "no record" (pwapp-format §2.5). Except THE PAGE'S RECORD
  // (`notFoundWhenEmpty`) idle: that page is never shown — the not-found page
  // replaces it — so its first frame stays the one every record it names
  // loads in, and a record page's frame stands for any `?id=` (E16).
  const seedSourceData = (): Record<string, SourceData> => {
    if (!dataSources) return {}
    const seeded: Record<string, SourceData> = {}
    const state = initialState ?? {}
    for (const source of dataSources) {
      // It waits for the sources it reads: loading, not the "nothing" it would ask for without their rows.
      if (sourceDeps(source, dataSources).length > 0) continue
      const scope = sourceCycle(source, dataSources) ? CIRCULAR : undefined
      if (source.kind === 'static' && !scope) {
        const rows = source.staticData
        const data =
          source.query && Array.isArray(rows)
            ? applyEntityQuery(rows as Record<string, unknown>[], resolveQueryState(source.query, state, me, undefined, caps) as EntityQuery).items
            : rows
        seeded[source.id] = { data, loading: false, error: null, key: requestKeyOf(source, state, me, signedIn, undefined, caps) }
        continue
      }
      if (writeOnly?.has(source.id) === true) continue
      const settled = settledWithoutRequest(source, state, requestKeyOf(source, state, me, signedIn, scope, caps), me, signedIn, scope, caps)
      if (settled && !(settled.idle === true && source.notFoundWhenEmpty === true)) seeded[source.id] = settled
    }
    if (!dataCache) return seeded
    for (const source of dataSources) {
      if (seeded[source.id]) continue
      const key = sourceDeps(source, dataSources).length > 0 ? undefined : dataSourceCacheKey(source, state, me, caps)
      if (!key) continue
      const hit = dataCache.get(key)
      if (hit !== undefined) {
        seeded[source.id] = { data: hit, loading: true, error: null, key: requestKeyOf(source, state, me, signedIn, undefined, caps) }
      }
    }
    return seeded
  }
  const [sourceData, setSourceData] = React.useState<Record<string, SourceData>>(seedSourceData)
  /** The in-flight fetch of each source — a newer one aborts it. */
  const controllersRef = React.useRef(new Map<string, AbortController>())
  // What a source whose query reads other sources can ask with (see QueryScope).
  const sourceDataRef = React.useRef(sourceData)
  sourceDataRef.current = sourceData
  const scopeOfRef = React.useRef<(source: SurfaceDataSourceDefinition) => QueryScope | undefined>(() => undefined)
  scopeOfRef.current = (source) => {
    const deps = sourceDeps(source, sourcesRef.current)
    if (deps.length === 0) return sourceCycle(source, sourcesRef.current) ? CIRCULAR : undefined
    const data: Record<string, unknown> = {}
    let ready = true
    for (const id of deps) {
      const entry = sourceDataRef.current[id]
      // On its way too while the loading mark is not drawn yet: an effect of the
      // commit before may still run, and would ask with the rows of before.
      if (!entry || entry.loading || controllersRef.current.has(id)) ready = false
      else data[id] = entry.data ?? []
    }
    return { ready, data }
  }
  // ADDRESS SEED APPLIED AFTER HYDRATION — render-time adjustment body.
  //
  // `useState` for `lastAppliedInitialState` is declared above; the if-body
  // lives here (after `sourceData`) so `setSourceData` is in scope.
  const pendingSeedRef = React.useRef<{ prevIS: Record<string, unknown>; entries: Array<[string, unknown]> } | null>(null)
  if (lastAppliedInitialState !== initialState) {
    setLastAppliedInitialState(initialState)
    const prevIS = lastAppliedInitialState ?? {}
    const nextIS = initialState ?? {}
    const iseDerivedKeys = new Set(Object.keys(derivedSeedsOf(nextIS)))
    // Collect keys that changed in initialState (non-derived only).
    const isChangedEntries: Array<[string, unknown]> = []
    for (const [k, v] of Object.entries(nextIS)) {
      if (!iseDerivedKeys.has(k) && prevIS[k] !== v) isChangedEntries.push([k, v])
    }
    applySeed(prevIS, isChangedEntries)
    // A render-phase update can be dropped: a page whose `page:open` ran a
    // capability action (its state writes queued in another lane) committed
    // the render WITHOUT the seed, while the seed was marked applied — the
    // record stayed idle and the page went not-found for a valid address.
    // The same seed is applied again after the commit (a no-op if it took).
    pendingSeedRef.current = { prevIS, entries: isChangedEntries }
  }
  function applySeed(prevIS: Record<string, unknown>, isChangedEntries: Array<[string, unknown]>): void {
    // Apply state changes — only where the user has not already overridden.
    setSurfaceState((current) => {
      const updates: Record<string, unknown> = {}
      for (const [k, v] of isChangedEntries) {
        if (current[k] === prevIS[k]) updates[k] = v
      }
      return Object.keys(updates).length > 0 ? { ...current, ...updates } : current
    })
    // RACE-FREE IDLE CLEARING.
    //
    // After the `setSurfaceState` above, the fetch effect will transition idle
    // sources to loading. But `useNotFoundReport` fires in the SAME effects
    // pass — before that `setSourceData({ loading: true })` is committed —
    // and therefore sees the stale `{ idle: true }` entry as "missing". When a
    // real address has just arrived (address changed from undefined), it calls
    // `address.notFound()` immediately — before the record is even requested.
    //
    // Fix: also clear stale idle entries here (render-time, like the state
    // adjustment). By the time effects fire, `sourceData[id]` is `undefined`
    // (which the expression context treats as loading = true), not `{ idle: true }`.
    // The fetch effect then transitions from "loading" to "loaded" or "missing"
    // normally. Only sources that will become ACTIVE under the new approximate
    // state are cleared — sources still idle under the new state are untouched,
    // and loaded/loading sources are unaffected by the `idle !== true` guard.
    if (isChangedEntries.length > 0 && dataSources && dataSources.length > 0) {
      const approxNewState = { ...prevIS, ...Object.fromEntries(isChangedEntries) }
      setSourceData((prevSrc) => {
        let anyChanged = false
        const result: typeof prevSrc = {}
        for (const [id, entry] of Object.entries(prevSrc)) {
          if (entry.idle !== true) {
            result[id] = entry
            continue
          }
          const srcDef = dataSources.find((s) => s.id === id)
          if (!srcDef || isIdleSource(srcDef, approxNewState, me, scopeOfRef.current(srcDef), caps)) {
            result[id] = entry  // still idle under new state — keep
            continue
          }
          // Source will become active — omit its entry so it shows as loading.
          anyChanged = true
        }
        return anyChanged ? result : prevSrc
      })
    }
  }
  React.useLayoutEffect(() => {
    const pending = pendingSeedRef.current
    if (!pending) return
    pendingSeedRef.current = null
    applySeed(pending.prevIS, pending.entries)
  })
  // Track whether initial fetch is complete. A page whose every fetched
  // source came out of the cache counts as loaded: the gate has nothing to
  // wait for that the visitor has not already seen.
  const [initialLoaded, setInitialLoaded] = React.useState(() => {
    if (!dataCache || !dataSources) return false
    const fetched = dataSources.filter((s) => dataSourceCacheKey(s, initialState ?? {}, me, caps) !== undefined)
    return fetched.length > 0 && fetched.every((s) => dataCache.get(dataSourceCacheKey(s, initialState ?? {}, me, caps)!) !== undefined)
  })

  // Stable ref to current state for use in fetch callbacks
  const stateRef = React.useRef(surfaceState)
  stateRef.current = surfaceState

  // Stable ref to sources
  const sourcesRef = React.useRef(dataSources)
  sourcesRef.current = dataSources

  // Stable ref to the entity facade (kind:'entity' sources query through it)
  const entityFacadeRef = React.useRef(entityFacade)
  entityFacadeRef.current = entityFacade

  // Stable ref to the connections context (kind:'entity'
  // sources with a `connector` route through the engine registry)
  const connectionsRef = React.useRef(connections)
  connectionsRef.current = connections

  /** The request each source was last fetched (or marked idle) for. */
  const requestKeysRef = React.useRef<Record<string, string>>({})

  // ---- setState action ----
  // Writing the value a key already holds changes nothing, so it renders
  // nothing and fetches nothing.
  const setStateValue = React.useCallback((key: string, value: unknown) => {
    setSurfaceState((prev) => {
      if (prev[key] === value) return prev
      return { ...prev, [key]: value }
    })
  }, [])

  // ---- addToState / removeFromState: a list held in state ----
  // Each change is made on the latest state (an updater), so two adds in one
  // tick both land. A key that holds no list is an empty one; an index that
  // is not a whole number inside the list changes nothing.
  const addToStateList = React.useCallback((key: string, value: unknown) => {
    setSurfaceState((prev) => ({ ...prev, [key]: stateValueAfter({ type: 'addToState', value }, prev[key]) }))
  }, [])
  const removeFromStateList = React.useCallback((key: string, index: unknown) => {
    setSurfaceState((prev) => {
      const next = stateValueAfter({ type: 'removeFromState', index }, prev[key])
      return next === prev[key] ? prev : { ...prev, [key]: next }
    })
  }, [])

  // ---- (Re-)register a source's definition for the current state ----
  // Registered even when the source is idle, so a form or a behavior writing
  // to it through the data service still finds it.
  const registerSource = React.useCallback(
    (source: SurfaceDataSourceDefinition, state: Record<string, unknown>) => {
      if (dataService.hasSource(source.id)) dataService.unregisterSource(source.id)
      const definition = mapSurfaceSourceToDefinition(source, state, meRef.current, scopeOfRef.current(source)?.data, caps)
      if (definition) dataService.registerSource(definition)
    },
    [dataService, caps]
  )

  // ---- Fetch a single source ----
  const fetchListed = React.useCallback(
    async (
      source: SurfaceDataSourceDefinition,
      state: Record<string, unknown>,
      signal: AbortSignal
    ): Promise<FetchOutcome> => {
      const failed = (err: unknown, status: number | null = null): FetchOutcome => ({
        kind: 'error',
        message: err instanceof Error ? err.message : String(err),
        code: failureCodeOf(err, status),
        status,
      })

      // State sources read from React state directly
      if (source.kind === 'state') {
        return { kind: 'ok', data: state[source.id], status: null, meta: null }
      }

      // Entity sources list records via the platform/entities facade.
      // Returns the items array so {{<id>}} binds directly to the list (e.g. a
      // table's `data`). Refreshed by refreshAll after a form→entity create.
      if (source.kind === 'entity') {
        if (!source.entityType) return { kind: 'ok', data: [], status: null, meta: null }

        // A source that names a `connector` routes through the
        // host-provided engine registry when that connection is registered
        // there. Registered-but-failed surfaces the reason as an honest
        // per-source error (`__errors.<id>`), never a crash; an unregistered
        // connection (or no registry at all) falls through to the
        // host's entity facade path.
        // `{{state.x}}` inside the query resolves against CURRENT state, so
        // a pagination block writing `state.page` or a segmented-control
        // writing `state.severity` reaches `query.pagination` / `query.filter`.
        // Before this, only REST endpoints saw state; connector queries went raw.
        const query = source.query ? (resolveQueryState(source.query, state, meRef.current, scopeOfRef.current(source)?.data, caps) as EntityQuery) : undefined
        // An AGGREGATE source asks for one number, never the rows. Its
        // filter resolves against state like `query` does, and the answer
        // binds `{ fn, field?, value, count }` (`{{<id>.value}}`), exempt
        // from the list wrap below. A counter on an intake collection is
        // allowed what a list of it is not, and a public one no longer hands
        // every row to a stranger so the page can count them.
        const aggregate = source.aggregate
          ? (resolveQueryState(source.aggregate, state, meRef.current, scopeOfRef.current(source)?.data, caps) as unknown as EntityAggregate)
          : undefined
        const entityType = source.entityType as EntityTypeId
        // The id the FACADE holds this source's records under: two connections
        // serving one type each have their own (entity-key.ts).
        const facadeType = (): EntityTypeId =>
          entityFacadeRef.current?.registry ? (entityKeyFor(entityFacadeRef.current.registry, source.entityType as string, source.connector) as EntityTypeId) : entityType
        // A REAL failure binds no rows, whatever `fallback` says
        // (source-failure). The code travels with the detail.
        const fail = (message: string, code?: SourceFailureCode): FetchOutcome => ({
          kind: 'error',
          message,
          code: code ?? 'error',
          status: typeof code === 'number' ? code : null,
        })
        // NOTHING IS CONNECTED to serve this source: the one case its
        // `fallback` is bound, cut by its query.
        const unconnected = (message: string): FetchOutcome => ({
          kind: 'error',
          message,
          code: 'unconnected',
          status: null,
          fallback: { data: fallbackRows(source.fallback, query) },
        })
        try {
          const engines = connectionsRef.current?.engines
          if (source.connector && engines) {
            const status = engines.getStatus(source.connector)
            if (status.state !== 'unregistered') {
              const engine = await engines.resolve(source.connector)
              if (engine) {
                if (aggregate) {
                  const agg = await aggregateThrough(engine, entityType, aggregate)
                  if (agg.success) return { kind: 'ok', data: agg.result, status: null, meta: null }
                  return fail(agg.error, agg.code)
                }
                const res = await engine.query(entityType, (query ?? {}) as EntityQuery)
                if (res.success) {
                  return {
                    kind: 'ok',
                    data: res.result.items,
                    status: null,
                    meta: null,
                    page: { total: res.result.total, hasMore: res.result.hasMore },
                  }
                }
                return fail(res.error, res.code)
              }
              // A configured connection whose engine could not be built: a
              // real failure, not a missing connection.
              const failedStatus = engines.getStatus(source.connector)
              return fail(
                failedStatus.state === 'failed'
                  ? failedStatus.reason
                  : `Connector engine '${source.connector}' unavailable`
              )
            }
            // Declared connector, nothing registered: a pattern shipped without
            // its connection. With a fallback this is the "sample data" path;
            // without one, today's facade route stays.
            if (source.fallback !== undefined) {
              return unconnected(`Connector '${source.connector}' is not connected`)
            }
          }

          const facade = entityFacadeRef.current
          if (!facade) {
            return source.fallback !== undefined
              ? unconnected('No entity facade available')
              : {
                  kind: 'ok',
                  data: aggregate
                    ? { fn: aggregate.fn, ...(aggregate.field ? { field: aggregate.field } : {}), value: null, count: 0 }
                    : [],
                  status: null,
                  meta: null,
                }
          }
          if (aggregate) {
            if (typeof facade.resolveAggregate === 'function') {
              // A count that cannot be served is an error, not a 0: bind
              // `fallback` and report it, same as a failed list.
              try {
                const agg = await facade.resolveAggregate(facadeType(), aggregate)
                return { kind: 'ok', data: agg, status: null, meta: null }
              } catch (err) {
                return failed(err)
              }
            }
            // A facade from before `resolveAggregate` lists; the rows it
            // returns are reduced here, same as a list-only engine.
            const viaList = await aggregateThrough(
              { query: async (t, q) => ({ success: true, result: await facade.resolveBinding(t, q) }) },
              facadeType(),
              aggregate
            )
            if (!viaList.success) return fail(viaList.error, viaList.code)
            return { kind: 'ok', data: viaList.result, status: null, meta: null }
          }
          const eds = createEntityDataSource(facade, {
            id: source.id,
            entityType: facadeType(),
            ...(query ? { query } : {}),
          })
          try {
            const result = await eds.fetch()
            return {
              kind: 'ok',
              data: result.items,
              status: null,
              meta: null,
              ...(typeof result.total === 'number' ? { page: { total: result.total, hasMore: result.hasMore === true } } : {}),
            }
          } catch (err) {
            return failed(err)
          }
        } catch (err) {
          return failed(err)
        }
      }

      // Everything else goes through the DataService, registered for THIS state.
      registerSource(source, state)
      // One record by id: `GET <endpoint>/<id>`, the id encoded by the data service, once.
      const one = recordIdOf(source, state, meRef.current, scopeOfRef.current(source)?.data, caps)
      const result = await dataService.fetchData(source.id, {
        signal,
        ...(source.headers ? { headers: source.headers } : {}),
        ...(typeof one === 'string' ? { recordId: one } : {}),
      })
      if (result.success) {
        return {
          kind: 'ok',
          data: result.data,
          status: result.metadata.status ?? null,
          meta: result.metadata.envelope ?? null,
          ...(result.metadata.page ? { page: result.metadata.page } : {}),
        }
      }
      // A refused read (401/403), a 404, a 500 or no answer at all is a REAL
      // failure: no rows, whatever `fallback` says (source-failure). The page
      // shows its own state from `__errorCodes.<id>`.
      const { error } = result
      return {
        kind: 'error',
        message: error.message,
        code:
          error.status !== undefined
            ? error.status
            : error.type === 'timeout'
              ? 'network'
              : failureCodeOf(error.cause),
        status: error.status ?? null,
      }
    },
    [dataService, registerSource, caps]
  )

  /**
   * A source fetched: a list, an aggregate — or ONE RECORD (`recordId`). An
   * entity source that reads one record asks its facade or connector for the
   * row with that id and binds the row itself; finding none is the not-found
   * state (404), as the record endpoint answers. With nothing connected it
   * draws the fallback row of that id, or none.
   */
  const fetchSource = React.useCallback(
    async (source: SurfaceDataSourceDefinition, state: Record<string, unknown>, signal: AbortSignal): Promise<FetchOutcome> => {
      if (source.kind !== 'entity' || !readsOneRecord(source)) return fetchListed(source, state, signal)
      const id = recordIdOf(source, state, meRef.current, scopeOfRef.current(source)?.data, caps)
      // Idle is decided before a fetch; asked anyway, it finds nothing.
      if (typeof id !== 'string') return { kind: 'ok', data: null, status: null, meta: null }
      const { recordId: _r, aggregate: _a, ...rest } = source
      const outcome = await fetchListed({ ...rest, query: oneRecordQuery(id) }, state, signal)
      const first = (rows: unknown): unknown => (Array.isArray(rows) ? (rows[0] ?? null) : rows)
      if (outcome.kind === 'error') {
        return outcome.fallback ? { ...outcome, fallback: { data: first(outcome.fallback.data) } } : outcome
      }
      const record = first(outcome.data)
      if (record === null || record === undefined) {
        return { kind: 'error', message: `No ${source.entityType} record "${id}"`, code: 404, status: 404 }
      }
      return { kind: 'ok', data: record, status: outcome.status, meta: null }
    },
    [fetchListed, caps]
  )

  // ---- Fetch a set of sources for the current state ----
  const fetchSources = React.useCallback(
    // `poll`: asked again by its own `refreshInterval` — a failure keeps the
    // rows of the same request (A POLL THAT FAILS KEEPS ITS ROWS, below).
    async (sources: readonly SurfaceDataSourceDefinition[], poll = false) => {
      const state = stateRef.current
      const settled: { source: SurfaceDataSourceDefinition; data: SourceData }[] = []
      const writeOnlySettled: SurfaceDataSourceDefinition[] = []
      const waiting: string[] = []
      const asking = new Set(sources.map((s) => s.id))
      const jobs: { source: SurfaceDataSourceDefinition; controller: AbortController; key: string }[] = []
      for (const source of sources) {
        controllersRef.current.get(source.id)?.abort()
        controllersRef.current.delete(source.id)
        const read = scopeOfRef.current(source)
        // A source it reads is asked again in this same pass: its rows so far are not the ones to ask with.
        const scope = read?.ready && sourceDeps(source, sourcesRef.current).some((id) => asking.has(id)) ? { ...read, ready: false } : read
        if (scope?.circular) warnSourceCycle(sourceCycle(source, sourcesRef.current) ?? [source.id])
        const key = requestKeyOf(source, state, meRef.current, signedInRef.current, scope, caps)
        requestKeysRef.current[source.id] = key
        // Reads another source that has not settled: it asks once that has.
        if (scope && !scope.ready) {
          waiting.push(source.id)
          registerSource(source, state)
          continue
        }
        // Waiting for the host to say who is signed in: loading, not asked.
        if (awaitsSession(source, signedInRef.current)) {
          registerSource(source, state)
          continue
        }
        const without = settledWithoutRequest(source, state, key, meRef.current, signedInRef.current, scope, caps)
        if (without) {
          settled.push({ source, data: without })
          registerSource(source, state)
          continue
        }
        // A form's write target nothing reads: no list request — not on
        // mount, not after a submit's refreshAll. Still registered, so the
        // form's write through the data service finds it.
        if (writeOnlyRef.current?.has(source.id) === true) {
          writeOnlySettled.push(source)
          registerSource(source, state)
          continue
        }
        const controller = new AbortController()
        controllersRef.current.set(source.id, controller)
        jobs.push({ source, controller, key })
      }

      // Sources settled without a request settle at once — idle: no data,
      // not loading, no error; refused for want of a session: no data,
      // "unauthenticated". The data of whatever was shown before belongs to
      // another request, so it goes. Fetched sources show their loading flag
      // and keep their data until the answer arrives (a filter change does
      // not blank the list meanwhile).
      setSourceData((prev) => {
        const next = { ...prev }
        for (const { source, data } of settled) next[source.id] = data
        // Loading, with the rows it had, like any source asked again.
        for (const id of waiting) if (next[id] !== undefined) next[id] = { ...next[id], loading: true, idle: false }
        for (const source of writeOnlySettled) {
          next[source.id] = { data: null, loading: false, error: null, status: null, meta: null, key: requestKeysRef.current[source.id] as string }
        }
        for (const { source } of jobs) {
          const p = prev[source.id]
          next[source.id] = {
            data: p?.data ?? null,
            loading: true,
            error: null,
            status: p?.status ?? null,
            meta: p?.meta ?? null,
            page: p?.page ?? null,
            ...(p?.key !== undefined ? { key: p.key } : {}),
            ...(p?.who !== undefined ? { who: p.who } : {}),
          }
        }
        return next
      })

      await Promise.all(
        jobs.map(async ({ source, controller, key }) => {
          let outcome: FetchOutcome
          try {
            outcome = await fetchSource(source, state, controller.signal)
          } catch (err) {
            outcome = {
              kind: 'error',
              message: err instanceof Error ? err.message : String(err),
              code: failureCodeOf(err),
              status: null,
            }
          }
          if (outcome.kind === 'error' && outcome.code !== 'unconnected' && !controller.signal.aborted) {
            // The detail is the developer's, so it goes to the console; the
            // page binds a sentence and a code.
            console.warn(`[surface] source "${source.id}" could not be served (${String(outcome.code)}): ${outcome.message}`)
          }
          if (controller.signal.aborted) return
          controllersRef.current.delete(source.id)
          setSourceData((prev) => {
            const before = prev[source.id]
            // AN ANSWER EQUAL BY VALUE to what is bound keeps the bound object
            // (a `refreshInterval` poll answers new objects with the same rows):
            // a block given it is not updated, or mounted again, for nothing —
            // and when nothing at all changed the page is not drawn again.
            const same = outcome.kind === 'ok' && before !== undefined && before.key === key && before.error === null && sameValue(before.data, outcome.data)
            if (same && outcome.kind === 'ok' && !before.loading && before.who === whoOf(meRef.current) && before.status === outcome.status && sameValue(before.meta, outcome.meta) && sameValue(before.page ?? null, outcome.page ?? null)) return prev
            const next = { ...prev }
            if (outcome.kind === 'ok') {
              next[source.id] = {
                data: same ? before!.data : outcome.data,
                loading: false,
                error: null,
                status: outcome.status,
                meta: outcome.meta,
                page: outcome.page ?? null,
                key,
                who: whoOf(meRef.current),
              }
            } else {
              // A REAL FAILURE BINDS NO ROWS (source-failure) — none of
              // another request's, and none of this one's from before either:
              // a refresh that fails, or rows seeded from the data cache, left
              // yesterday's record on screen next to `__errorCodes.<id>`, and
              // the page drew a session under a 500. Only "unconnected" binds
              // rows: its `fallback`, cut by the query.
              //
              // A POLL THAT FAILS FOR A WHILE KEEPS ITS ROWS: a source asked
              // again by its own `refreshInterval` keeps the rows its same
              // request last answered, and binds the failure beside them. A chat's
              // messages vanished on one failed poll and came back on the
              // next good one.
              const p = prev[source.id]
              // Only a failure that may pass on its own (network, timeout, 408,
              // 429, 5xx), and only for the person the rows were read as: a 401,
              // 403, 404 or 410, or another person signed in, clears them.
              const keep =
                poll &&
                isTransientFailure(outcome.code) &&
                p !== undefined &&
                p.key === key &&
                p.who === whoOf(meRef.current) &&
                p.data !== null &&
                p.data !== undefined
              next[source.id] = keep
                ? { ...p, loading: false, error: outcome.message, errorCode: outcome.code, status: outcome.status }
                : {
                    data: outcome.fallback ? outcome.fallback.data : null,
                    loading: false,
                    error: outcome.message,
                    errorCode: outcome.code,
                    status: outcome.status,
                    meta: null,
                    key,
                  }
            }
            return next
          })
          if (outcome.kind === 'ok') {
            const cacheKey = sourceDeps(source, sourcesRef.current).length > 0 ? undefined : dataSourceCacheKey(source, state, meRef.current, caps)
            if (cacheKey) dataCacheRef.current?.set(cacheKey, outcome.data)
          }
        })
      )

      // A pass whose every fetch was superseded settles nothing; the pass
      // that superseded it will.
      if (jobs.length > 0 && jobs.every((j) => j.controller.signal.aborted)) return
      // A source that waited for these rows is asked next; the first pass ends with it.
      if (Object.values(requestKeysRef.current).some((key) => key.endsWith(AWAITING_SOURCES))) return
      setInitialLoaded(true)
    },
    [fetchSource, registerSource, caps]
  )

  // ---- Fetch every source (refreshAll) ----
  const fetchAllSources = React.useCallback(async () => {
    const sources = sourcesRef.current
    if (!sources || sources.length === 0) {
      setInitialLoaded(true)
      return
    }
    await fetchSources(sources)
  }, [fetchSources])

  // ---- Refresh a single source ----
  const refreshSource = React.useCallback(
    async (sourceId: string, poll = false) => {
      const source = sourcesRef.current?.find((s) => s.id === sourceId)
      if (!source) return
      await fetchSources([source], poll)
    },
    [fetchSources]
  )

  // ---- Initial fetch + refetch of the sources whose request changed ----
  React.useEffect(() => {
    // The address and the session arrive in the host's next render; asked now,
    // each source that reads them would be asked for an empty key first.
    if (hold) return
    const sources = dataSources ?? []
    const present = new Set(sources.map((s) => s.id))
    for (const id of Object.keys(requestKeysRef.current)) {
      if (present.has(id)) continue
      delete requestKeysRef.current[id]
      controllersRef.current.get(id)?.abort()
      controllersRef.current.delete(id)
      if (dataService.hasSource(id)) dataService.unregisterSource(id)
    }
    if (sources.length === 0) {
      setInitialLoaded(true)
      return
    }
    const changed = sources.filter((s) => requestKeyOf(s, surfaceState, me, signedIn, scopeOfRef.current(s), caps) !== requestKeysRef.current[s.id])
    if (changed.length > 0) void fetchSources(changed)
    // Nothing new to ask (another page whose sources are all the layout's):
    // settled — unless a fetch is still in flight, as on a hydrated page whose
    // visitor becomes known before its rows arrive; that fetch settles it.
    else if (controllersRef.current.size === 0) setInitialLoaded(true)
  }, [dataSources, surfaceState, me, signedIn, sourceData, fetchSources, dataService, hold, caps])

  // ---- Unmount: abort what is in flight, forget what was fetched ----
  // Forgetting matters under StrictMode's mount → unmount → mount: the second
  // mount must fetch again, not believe the aborted first pass succeeded.
  React.useEffect(() => {
    const controllers = controllersRef.current
    return () => {
      for (const controller of controllers.values()) controller.abort()
      controllers.clear()
      requestKeysRef.current = {}
      for (const source of sourcesRef.current ?? []) {
        if (dataService.hasSource(source.id)) dataService.unregisterSource(source.id)
      }
    }
  }, [dataService])

  // ---- Auto-refresh intervals ----
  React.useEffect(() => {
    // Inert (editor/preview): never start auto-refresh timers.
    if (!dataSources || interactionMode === 'inert') return

    const intervals: ReturnType<typeof setInterval>[] = []

    for (const source of dataSources) {
      if (source.refreshInterval && source.refreshInterval > 0) {
        const interval = setInterval(() => {
          void refreshSource(source.id, true)
        }, source.refreshInterval)
        intervals.push(interval)
      }
    }

    return () => {
      for (const interval of intervals) {
        clearInterval(interval)
      }
    }
  }, [dataSources, refreshSource, interactionMode])

  // ---- Build expression context ----
  const expressionData = React.useMemo(() => {
    const ctx: Record<string, unknown> = { state: surfaceState }
    // Per-source loading flags for skeleton UIs: `{{__loading.<sourceId>}}` /
    // `{{__anyLoading}}`. A declared source with no sourceData entry yet has
    // not even started its first fetch (the fetch effect runs after first
    // paint) — report it as loading so a skeleton shows from frame one
    // instead of flashing the block's empty state. `state`-kind sources read
    // synchronously from React state and are never "loading".
    const loadingMap: Record<string, boolean> = {}
    let anyLoading = false
    // Per-source errors — `{{__errors.<sourceId>}}` — so a block can
    // distinguish "fetch failed" from "fetched, genuinely empty" instead of
    // showing a false empty-state. The value is a reason code (truthy; the
    // page writes its own words for it); null when healthy. The HTTP status
    // is `{{__errorCodes.<sourceId>}}` (source-failure).
    const errorMap: Record<string, SourceFailureReason | null> = {}
    const errorCodeMap: Record<string, SourceFailureCode | null> = {}
    let anyError = false
    // `{{__status.<id>}}` — the HTTP status of the last answer (200, 404, …);
    // null for a network failure, an idle source or a non-HTTP kind.
    // `{{__notFound.<id>}}` — status 404, so "no such order" and "connection
    // error" can be told apart. `{{__idle.<id>}}` — a REST source
    // not fetched because a required path value is empty.
    // `{{__meta.<id>}}` — the envelope `returns` unwrapped the list from
    // (`total`, `skip`, `limit` …); null when there is none.
    const statusMap: Record<string, number | null> = {}
    const notFoundMap: Record<string, boolean> = {}
    const idleMap: Record<string, boolean> = {}
    const metaMap: Record<string, Readonly<Record<string, unknown>> | null> = {}
    // `{{__total.<id>}}` / `{{__hasMore.<id>}}` — how many rows match before
    // paging, and whether rows exist past the ones bound (data-protocol §3.1):
    // a pager's "next", a "showing the latest 100" note.
    const totalMap: Record<string, number | null> = {}
    const hasMoreMap: Record<string, boolean> = {}
    for (const source of dataSources ?? []) {
      const entry = sourceData[source.id]
      const loading =
        source.kind === 'state' || writeOnly?.has(source.id) === true ? false : entry ? entry.loading : true
      loadingMap[source.id] = loading
      if (loading) anyLoading = true
      const code = entry?.error ? (entry.errorCode ?? 'error') : null
      errorMap[source.id] = code === null ? null : sourceFailureReason(code)
      errorCodeMap[source.id] = code
      if (code !== null) anyError = true
      const status = entry?.status ?? null
      statusMap[source.id] = status
      notFoundMap[source.id] = status === 404
      idleMap[source.id] = entry?.idle === true
      metaMap[source.id] = entry?.meta ?? null
      totalMap[source.id] = entry?.page?.total ?? null
      hasMoreMap[source.id] = entry?.page?.hasMore === true
    }
    /**
     * A LIST SOURCE ALWAYS BINDS AS A LIST.
     *
     * The entity path returns `result.items` — an array. The rest path
     * returned the whole JSON body, or, since `returns` landed, the plucked
     * value. So the same block bound to `{{data.Product}}` received an array
     * from our store and an object from anyone else's, and swapping a model
     * from platform to a connection quietly changed what every bound block
     * got. One shape.
     *
     * `static` and `state` are the documented exceptions and stay untouched:
     * a state source is routinely a scalar, and wrapping it would break every
     * shipped surface that reads one.
     */
    const LIST_KINDS = new Set(['rest', 'entity', 'graphql'])
    const kindById = new Map((dataSources ?? []).map((s) => [s.id, s.kind]))
    // An AGGREGATE source is one number, not a list of one: wrapping
    // `{ value }` into `[{ value }]` would still read through the single-
    // element fallthrough, but `.length` would lie and `count` would hide.
    // An entity source, and the rest source an own-records aggregate is
    // served as (it keeps its `aggregate`, data-protocol §2.2–2.3).
    const aggregateIds = new Set(
      (dataSources ?? []).filter((s) => (s.kind === 'entity' || s.kind === 'rest') && s.aggregate !== undefined).map((s) => s.id)
    )
    // ONE RECORD (`recordId`) binds the record object: `{{booking.name}}`.
    const oneRecordIds = new Set((dataSources ?? []).filter(readsOneRecord).map((s) => s.id))
    for (const [key, value] of Object.entries(sourceData)) {
      const listy = LIST_KINDS.has(kindById.get(key) ?? '') && !aggregateIds.has(key) && !oneRecordIds.has(key)
      ctx[key] =
        listy && value.data != null && !Array.isArray(value.data) ? [value.data] : value.data
    }
    ctx['__loading'] = loadingMap
    ctx['__anyLoading'] = anyLoading
    ctx['__errors'] = errorMap
    ctx['__errorCodes'] = errorCodeMap
    ctx['__anyError'] = anyError
    ctx['__status'] = statusMap
    ctx['__notFound'] = notFoundMap
    ctx['__idle'] = idleMap
    ctx['__meta'] = metaMap
    ctx['__total'] = totalMap
    ctx['__hasMore'] = hasMoreMap
    return ctx
  }, [surfaceState, sourceData, dataSources, writeOnly])

  // ---- Derived seeds: evaluated ONCE, when the first data pass has settled ----
  // Against the whole page scope (state, every source, `__meta` …), so a seed
  // can count the rows it will filter. A key something already wrote — the
  // address, a control that mounted first — keeps that value.
  const derivedDoneRef = React.useRef(false)

  // ---- Another page in the same mount (`pageKey`) ----
  // The blocks both pages draw — an app layout's (receipt §4) — stay mounted;
  // the page's own state starts from its seeds, as on a fresh mount, and so do
  // its sources, but for one whose request is the one last asked (the layout's,
  // or one two pages declare alike): it is kept as it is, settled or on its
  // way. The seed the cache holds for it is marked loading for a fetch that
  // will not come, and a source of the same id with another request must not
  // show the last page's rows. The fetch effect asks only for the sources
  // whose request is new.
  const [shownPage, setShownPage] = React.useState(pageKey)
  if (shownPage !== pageKey) {
    setShownPage(pageKey)
    const seededState = seedState()
    setSurfaceState(seededState)
    setLastAppliedInitialState(initialState)
    const asked = requestKeysRef.current
    const same = (dataSources ?? []).filter((source) => requestKeyOf(source, seededState, me, signedIn, scopeOfRef.current(source), caps) === asked[source.id])
    const seeded = seedSourceData()
    setSourceData((prev) => {
      const next: Record<string, SourceData> = { ...seeded }
      for (const { id } of same) {
        const entry = prev[id]
        if (entry !== undefined) next[id] = entry
        else delete next[id]
      }
      return next
    })
    setInitialLoaded(false)
    derivedDoneRef.current = false
  }
  React.useEffect(() => {
    if (!initialLoaded || derivedDoneRef.current) return
    derivedDoneRef.current = true
    for (const [key, template] of Object.entries(derivedSeeds)) {
      if (stateRef.current[key] !== undefined) continue
      // A seed that cannot be evaluated is no value — never its template.
      const value = resolveValueIn(template, expressionData, { ...(locale ? { locale } : {}), ...(caps ? { capabilityScope: caps } : {}) })
      setStateValue(key, carriesExpression(value) ? undefined : value)
    }
  }, [initialLoaded, derivedSeeds, expressionData, setStateValue, locale, caps])

  return {
    expressionData,
    surfaceState,
    initialLoaded,
    setStateValue,
    addToStateList,
    removeFromStateList,
    refreshSource,
    fetchAllSources,
  }
}

// ============================================================
// canonicalizeEventType
// ============================================================

/**
 * Normalize case without translating obsolete dotted triggers.
 */
export function canonicalizeEventType(raw: string): string {
  // The one rule the validator reads events by too (contracts normalizeEventName).
  return normalizeEventName(raw)
}

// ============================================================
// behaviorTargets
// ============================================================

/**
 * Whether a behavior aimed at `targetBlockId` hears an event from `blockId`.
 *
 * A block inside a `repeat` is drawn once per row, each copy with the id
 * `<id>--<index>` (`<id>--<outer>--<inner>` in a nested repeat) — the id the
 * event carries. The receipt can only name the TEMPLATE id; matching it
 * exactly meant a behavior aimed at a repeated block never fired. The
 * template id names every copy; a copy id still names that one copy.
 */
export function behaviorTargets(targetBlockId: string, blockId: string): boolean {
  if (blockId === targetBlockId) return true
  if (!blockId.startsWith(`${targetBlockId}--`)) return false
  return /^(--\d+)+$/.test(blockId.slice(targetBlockId.length))
}

// ============================================================
// isSurfaceAction
// ============================================================

export function isSurfaceAction(value: unknown): value is SurfaceAction {
  if (!value || typeof value !== 'object') return false
  const obj = value as Record<string, unknown>
  return (
    obj.type === 'setState' ||
    obj.type === 'addToState' ||
    obj.type === 'removeFromState' ||
    obj.type === 'refresh' ||
    obj.type === 'refreshAll' ||
    obj.type === 'cancelWrite' ||
    obj.type === 'showBlock' ||
    obj.type === 'hideBlock' ||
    obj.type === 'navigate' ||
    obj.type === 'download' ||
    obj.type === 'print' ||
    obj.type === 'copy' ||
    obj.type === 'share' ||
    obj.type === 'write' ||
    obj.type === 'capability' ||
    isAuthAction(value)
  )
}

/**
 * Guard the `navigate` action against XSS: only http(s) absolute URLs and
 * relative/anchor URLs may be navigated to. A scheme like `javascript:`,
 * `data:`, or `vbscript:` is rejected so a stored behavior cannot execute
 * script in a published-surface visitor's context. Control characters are
 * stripped first to defeat `java\tscript:`-style scheme smuggling.
 */
export function isSafeNavigateUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  const readable = readableUrl(url)
  if (readable === '') return false
  // `//host` and `/\host` (a browser reads `\` as `/`) leave the origin, as for a data-driven link.
  if (readable.startsWith('//') || readable.startsWith('/\\')) return false
  const s = urlSchemeOf(url)
  if (s === null) return true // relative path / query / hash
  return s === 'http' || s === 'https'
}

// ============================================================
// DataBoundSurfaceRenderer COMPONENT
// ============================================================

/**
 * Data-bound surface renderer.
 *
 * If nothing on the surface is dynamic (see surfaceNeedsDataBinding), renders
 * SurfaceRenderer directly (zero overhead).
 * Otherwise, wraps with DataCapabilityProvider for DataService context, then
 * fetches data, manages state, resolves expressions, and intercepts events.
 */
export function DataBoundSurfaceRenderer(props: DataBoundSurfaceRendererProps): React.ReactElement {
  const { surface, onEvent, behaviors: hostBehaviors, onNavigateAction, onTitle, onDescription, dataServiceConfig, identity: auth, ...rest } = props
  const { blocks, appearance, capabilities, title, description } = surface
  // dataSources + initialState + declared behaviors live under platform/persistence config
  const { dataSources, initialState, behaviors: declaredBehaviors } = extractPersistenceSeeds(surface)
  // Declared (JSON) first, host (its store) after — same id in both: host wins.
  const behaviors = React.useMemo<readonly RuntimeBehavior[] | undefined>(() => {
    if (!declaredBehaviors?.length) return hostBehaviors
    if (!hostBehaviors?.length) return declaredBehaviors
    const hostIds = new Set(hostBehaviors.map((b) => b.id))
    return [...declaredBehaviors.filter((b) => !hostIds.has(b.id)), ...hostBehaviors]
  }, [declaredBehaviors, hostBehaviors])
  const visit = useVisit(auth)
  const hasBehaviors = Boolean(behaviors && behaviors.length > 0)
  const dataBound = hasBehaviors || surfaceNeedsDataBinding(surface) || readsMessages(title) || readsMessages(description)

  // A page with nothing dynamic still has a title; one with expressions in it
  // is resolved by DataBoundInner, against what has loaded.
  const literalTitle =
    !dataBound && typeof title === 'string' && title.trim() && !title.includes('{{') ? title : undefined
  React.useEffect(() => {
    if (!dataBound) onTitle?.(literalTitle)
  }, [dataBound, literalTitle, onTitle])
  const literalDescription =
    !dataBound && typeof description === 'string' && description.trim() && !description.includes('{{') ? description : undefined
  React.useEffect(() => {
    if (!dataBound) onDescription?.(literalDescription)
  }, [dataBound, literalDescription, onDescription])

  // Nothing dynamic — no sources, no state, no behaviors, no form bindings, no
  // block action: pass through directly (zero overhead). Write-only surfaces
  // (formBindings without any read source) and state-only wizards must NOT
  // take it — see surfaceNeedsDataBinding() and hasEntityFormBindings().
  if (!dataBound) {
    const passthrough: RenderableSurface = {
      // `id` FORWARDED, not dropped. SurfaceRenderer derives its scope from
      // `surface.id`: with an id the per-surface rules key off the attribute
      // VALUE (`[data-pw-surface="<id>"]`), without one they fall back to the
      // value-less `[data-pw-surface]` and every surface in a document shares
      // them. Rebuilding the surface object here silently erased the id, so the
      // scoping degraded on this path while looking correct in the source.
      ...(surface.id !== undefined ? { id: surface.id } : {}),
      blocks,
      ...(appearance !== undefined ? { appearance } : {}),
      ...(capabilities !== undefined ? { capabilities } : {}),
    }
    // A static page still has the shell's account control, whose event
    // carries its `auth:*` action (`payload.action`): handed to the host here
    // as the data-bound path's dispatcher would.
    const passthroughEvent =
      auth?.onAction && rest.interactionMode !== 'inert'
        ? (event: SurfaceEvent): void => {
            const action = (event.payload as { action?: unknown } | undefined)?.action
            if (isAuthAction(action)) performAuthAction(auth, action, eventValues(event))
            onEvent?.(event)
          }
        : onEvent
    return passthroughEvent ? (
      <SurfaceRenderer surface={passthrough} onEvent={passthroughEvent} {...rest} />
    ) : (
      <SurfaceRenderer surface={passthrough} {...rest} />
    )
  }

  // Wrap with DataCapabilityProvider to provide DataService context
  return (
    <DataCapabilityProvider key={visit} {...(dataServiceConfig ? { config: dataServiceConfig } : {})}>
      {onEvent ? (
        <DataBoundInner
          {...(surface.id !== undefined ? { surfaceId: surface.id } : {})}
          blocks={blocks}
          dataSources={dataSources ?? []}
          initialState={initialState}
          appearance={appearance}
          capabilities={capabilities}
          {...(behaviors !== undefined ? { behaviors } : {})}
          {...(onNavigateAction !== undefined ? { onNavigateAction } : {})}
          {...(title !== undefined ? { title } : {})}
          {...(onTitle !== undefined ? { onTitle } : {})}
          {...(description !== undefined ? { description } : {})}
          {...(onDescription !== undefined ? { onDescription } : {})}
          {...(auth !== undefined ? { auth } : {})}
          onEvent={onEvent}
          rendererProps={rest}
        />
      ) : (
        <DataBoundInner
          {...(surface.id !== undefined ? { surfaceId: surface.id } : {})}
          blocks={blocks}
          dataSources={dataSources ?? []}
          initialState={initialState}
          appearance={appearance}
          capabilities={capabilities}
          {...(behaviors !== undefined ? { behaviors } : {})}
          {...(onNavigateAction !== undefined ? { onNavigateAction } : {})}
          {...(title !== undefined ? { title } : {})}
          {...(onTitle !== undefined ? { onTitle } : {})}
          {...(description !== undefined ? { description } : {})}
          {...(onDescription !== undefined ? { onDescription } : {})}
          {...(auth !== undefined ? { auth } : {})}
          rendererProps={rest}
        />
      )}
    </DataCapabilityProvider>
  )
}

// ============================================================
// DataBoundInner (split to allow hooks — needs DataCapabilityProvider ancestor)
// ============================================================

interface DataBoundInnerProps {
  /** The surface's scope id — threaded through because this component receives
   * the surface DECOMPOSED into pieces, and `id` was never one of the pieces.
   * Without it the rebuilt surface below has no id and SurfaceRenderer falls
   * back to the value-less `[data-pw-surface]` scope. */
  surfaceId?: string
  blocks: readonly Block[]
  dataSources: readonly SurfaceDataSourceDefinition[]
  initialState: Readonly<Record<string, unknown>> | undefined
  appearance?: RenderableSurface['appearance']
  capabilities?: RenderableSurface['capabilities']
  onEvent?: (event: SurfaceEvent) => void
  behaviors?: readonly RuntimeBehavior[]
  onNavigateAction?: (url: string) => boolean
  title?: string
  onTitle?: (title: string | undefined) => void
  description?: string
  onDescription?: (description: string | undefined) => void
  auth?: SurfaceAuthHost
  rendererProps: Omit<SurfaceRendererProps, 'surface' | 'onEvent'>
}

function DataBoundInner({
  surfaceId,
  blocks,
  dataSources,
  initialState,
  appearance,
  capabilities,
  onEvent,
  behaviors,
  onNavigateAction,
  title,
  onTitle,
  description,
  onDescription,
  auth,
  rendererProps,
}: DataBoundInnerProps): React.ReactElement {
  const interactionMode = rendererProps.interactionMode ?? 'live'
  const entityFacade = (rendererProps as { entityFacade?: EntityFacade }).entityFacade
  // Same pass-through route as entityFacade: declared on
  // DataBoundSurfaceRendererProps, travels inside rendererProps.
  const loadingStrategy =
    (rendererProps as { loadingStrategy?: 'gate' | 'immediate' }).loadingStrategy ?? 'gate'
  // Connections context travels the same pass-through route
  // (declared on SurfaceRendererProps, so it also reaches SurfaceRenderer's
  // SurfaceConnectionsContext provider via the rendererProps spread below).
  const connections = (rendererProps as { connections?: SurfaceConnectionsValue }).connections
  const dataCache = (rendererProps as { dataCache?: SurfaceDataCache }).dataCache
  const linkHref = (rendererProps as { linkHref?: LinkHref }).linkHref
  const locale = (rendererProps as { locale?: string }).locale
  // The capabilities of THIS app: another app in the page may have the same namespace.
  const capabilityScope = (rendererProps as { capabilityScope?: CapabilityScope }).capabilityScope
  // Keyed by the ids, so a re-render that changes nothing hands useSurfaceData
  // the same set (its expression context depends on it).
  const writeOnlyKey = React.useMemo(
    () => [...writeOnlySourceIds({ blocks, dataSources, capabilities, behaviors })].sort().join('\n'),
    [blocks, dataSources, capabilities, behaviors]
  )
  const writeOnly = React.useMemo<ReadonlySet<string>>(
    () => new Set(writeOnlyKey === '' ? [] : writeOnlyKey.split('\n')),
    [writeOnlyKey]
  )
  // WHO IS SIGNED IN, beside the page's data: `{{__auth.*}}` and its shorthand
  // `{{me.*}}` (= `__auth.user`). The host's state, read-only — no source
  // fetches it and no action writes it; a query value may read it.
  const authState = auth?.state ?? SIGNED_OUT
  const { expressionData: pageData, surfaceState, initialLoaded, setStateValue, addToStateList, removeFromStateList, refreshSource, fetchAllSources } =
    useSurfaceData(
      dataSources,
      initialState,
      interactionMode,
      entityFacade,
      connections,
      dataCache,
      writeOnly,
      locale,
      authState.user,
      auth ? (authState.pending === true ? 'pending' : authState.signedIn) : undefined,
      (rendererProps as { pageKey?: string }).pageKey,
      (rendererProps as { holdData?: boolean }).holdData === true,
      capabilityScope
    )
  const pageScope = React.useMemo<Record<string, unknown>>(
    () => ({ ...pageData, __auth: authState, me: authState.user }),
    [pageData, authState]
  )
  // A RECORD PAGE KEEPS ITS LOADING FRAME until its record has come, and a
  // record that is not there is never drawn empty when the host will replace
  // the page with its not-found page (address-sync.ts, withRecordFrameHeld):
  // the swap moves nothing (E-3).
  const hostAddress = (rendererProps as { address?: SurfaceAddress }).address
  const live = interactionMode !== 'inert'
  const replaceable = hostAddress !== undefined && live
  const expressionData = React.useMemo<Record<string, unknown>>(
    () => withRecordFrameHeld(dataSources, pageScope, { live, replaceable }) as Record<string, unknown>,
    [dataSources, pageScope, live, replaceable]
  )
  // The page scope as bound NOW, for actions resolved at dispatch time.
  const expressionDataRef = React.useRef(expressionData)
  expressionDataRef.current = expressionData

  // The app's words, read by `{{t('…')}}` (expressions §6), in the locale drawn.
  const appWords = useAppMessages()
  const clock = (rendererProps as { clock?: unknown }).clock
  const fixedClock = typeof clock === 'number' && Number.isFinite(clock) ? clock : undefined
  const wordHelpers = React.useMemo(
    () => ({ ...messageHelpers(appWords, locale), ...(fixedClock !== undefined ? clockHelpers(fixedClock) : {}) }),
    [appWords, locale, fixedClock]
  )
  // How an action is resolved on this page, read when a write has finished.
  const resolveOptionsRef = React.useRef<Parameters<typeof resolveAfterWrite>[2]>({})
  resolveOptionsRef.current = { ...(linkHref ? { linkHref } : {}), ...(locale ? { locale } : {}), ...(capabilityScope ? { capabilityScope } : {}), helpers: wordHelpers }

  // THE TITLE OF THIS RECORD'S PAGE. `{{dish.0.name}}` is the dish once it
  // has loaded; until then (or when it resolves to nothing) the host shows
  // its own. A title an expression could not resolve stays unreported rather
  // than putting braces in the tab.
  const resolveText = React.useCallback(
    (template: string | undefined): string | undefined => {
      if (typeof template !== 'string' || !template.trim()) return undefined
      const value = resolveValueIn(template, expressionData, { ...(locale ? { locale } : {}), ...(capabilityScope ? { capabilityScope } : {}), helpers: wordHelpers })
      if (value === undefined || value === null) return undefined
      const text = String(value).trim()
      return text === '' || text.includes('{{') ? undefined : text
    },
    [expressionData, locale, wordHelpers, capabilityScope]
  )
  const resolvedTitle = React.useMemo(() => resolveText(title), [resolveText, title])
  React.useEffect(() => {
    onTitle?.(resolvedTitle)
  }, [resolvedTitle, onTitle])
  // The page's description, the same way (its <meta name="description">).
  const resolvedDescription = React.useMemo(() => resolveText(description), [resolveText, description])
  React.useEffect(() => {
    onDescription?.(resolvedDescription)
  }, [resolvedDescription, onDescription])

  // The `write` action's way to a source — the same one a form binding uses.
  const dataService = useDataService()
  const writeRecord = React.useMemo(
    () => createSourceWriter({ dataSources, entityFacade, dataService, engines: connections?.engines }),
    [dataSources, entityFacade, dataService, connections]
  )
  const readsOneRecordSource = React.useCallback(
    (sourceId: string): boolean => {
      const source = dataSources?.find((x) => x.id === sourceId)
      return Boolean(source && readsOneRecord(source))
    },
    [dataSources]
  )
  /** The id of the record a one-record source (`recordId`) holds now, or undefined. */
  const heldRecordId = React.useCallback(
    (sourceId: string): string | undefined => {
      const source = dataSources?.find((s) => s.id === sourceId)
      if (!source || !readsOneRecord(source)) return undefined
      // Only a record that has settled AND is the one the source asks for now:
      // while it loads, or after the address moved on, the record held is not
      // the one on screen, and a write to it would hit another record.
      const data = expressionDataRef.current
      if ((data['__loading'] as Record<string, unknown> | undefined)?.[sourceId] === true) return undefined
      const held = data[sourceId] as { id?: unknown } | null | undefined
      const id = held && typeof held === 'object' ? held.id : undefined
      if (typeof id !== 'string' && typeof id !== 'number') return undefined
      const asked = recordIdOf(source, (data['state'] as Record<string, unknown> | undefined) ?? {}, data['me'], data, capabilityScope)
      return asked !== null && asked !== undefined && asked === String(id) ? String(id) : undefined
    },
    [dataSources, capabilityScope]
  )

  /**
   * THE WRITE ACTION: one record created, updated or deleted, the page state
   * driven through its lifecycle like a form's, and every source fetched
   * again afterwards so what the page shows is what the server now holds. The
   * server decides whether the caller may (access rules); a refusal is a
   * failed write: its reason code, the refused fields and the detail.
   */
  // The dispatcher, for a write's `onSuccess` (it is declared below and calls
  // runWrite itself).
  const dispatchRef = React.useRef<((action: SurfaceAction) => void) | null>(null)
  // The writes under way per source, for `cancelWrite`.
  const writesRef = React.useRef(new Map<string, Set<AbortController>>())
  const cancelWrite = React.useCallback((sourceId: string): void => {
    for (const controller of writesRef.current.get(sourceId) ?? []) controller.abort()
  }, [])
  const runWriteRef = React.useRef<((action: WriteAction) => Promise<BlockActionOutcome>) | null>(null)
  // Resolves to how the write ended (5.0.1), for `ctx.perform`: a click
  // that fires it ignores the promise as before.
  const runWrite = React.useCallback(
    async (action: WriteAction): Promise<BlockActionOutcome> => {
      const sk = action.statusKeys
      // The state keys this write sets, as set: onSuccess / onError read them
      // so (data-protocol: run "once its statusKeys are set"), though the
      // page's state has not taken them yet.
      const statusSet: Record<string, unknown> = {}
      const put = (key: string, value: unknown): void => {
        statusSet[key] = value
        setStateValue(key, value)
      }
      const afterWrite = (extra: Record<string, unknown>): Record<string, unknown> => {
        const data = expressionDataRef.current
        return { ...data, state: { ...((data['state'] as Record<string, unknown> | undefined) ?? {}), ...statusSet }, ...extra }
      }
      if (sk?.loading) put(sk.loading, true)
      if (sk?.progress) put(sk.progress, 0)
      if (sk?.success) put(sk.success, false)
      if (sk?.error) put(sk.error, false)
      if (sk?.reason) put(sk.reason, '')
      if (sk?.fields) put(sk.fields, [])
      if (sk?.detail) put(sk.detail, '')
      // A declared id is used only as the request will use it (recordIdText):
      // one that is blank, `.`, `..` or unresolved is no id, and is refused below.
      const named = recordIdText(action.id) ?? undefined
      // A write that OMITS `id`, to a source that reads ONE (`recordId`): the
      // record it holds, when it is the one the source asks for now (data-
      // protocol §1.3). A declared id that resolved to nothing is refused:
      // falling back to the held record could write to another one.
      const declaresId = Object.prototype.hasOwnProperty.call(action, 'id')
      const held = !declaresId && action.op !== 'create' ? heldRecordId(action.sourceId) : undefined
      const id = named ?? held
      // A declared `path` that resolved to nothing is refused too: the write
      // would go to the source's default target instead.
      const declaresPath = Object.prototype.hasOwnProperty.call(action, 'path')
      const pathProblem = declaresPath ? writePathProblem(action.path) : undefined
      const refusal = pathProblem
        ? `the address (path) of this write cannot be used: ${pathProblem}; nothing was written`
        : action.op === 'create' || id !== undefined
          ? undefined
          : declaresId
            ? 'the record id of this write resolved to nothing; nothing was written'
            : readsOneRecordSource(action.sourceId)
              ? 'the record this write would change is not settled (still loading, or the address moved on); nothing was written'
              : undefined
      const controller = new AbortController()
      const running = writesRef.current.get(action.sourceId) ?? new Set<AbortController>()
      writesRef.current.set(action.sourceId, running.add(controller))
      const result = refusal
        ? ({ success: false, error: { type: 'unknown', message: refusal } } as Awaited<ReturnType<typeof writeRecord>>)
        : await writeRecord(action.sourceId, {
        op: action.op,
        ...(id !== undefined ? { id } : {}),
        ...(action.values ? { values: action.values } : {}),
        ...(action.method ? { method: action.method } : {}),
        // Forwarded on the same condition the gate above checks: a path the action declares.
        ...(declaresPath ? { path: String(action.path) } : {}),
        ...(sk?.progress ? { onProgress: (fraction: number) => put(sk.progress as string, Math.round(fraction * 100)) } : {}),
        signal: controller.signal,
      }).finally(() => running.delete(controller))
      if (sk?.loading) put(sk.loading, false)
      if (sk?.progress && !result.success) put(sk.progress, 0)
      if (result.success) {
        if (sk?.success) put(sk.success, true)
        await fetchAllSources()
        // `result` is the record the write returned, with its id. What the
        // click already read stays as it was read (resolveAfterWrite).
        const written = { ...(result.data ?? {}), id: result.id }
        const onSuccess = resolveAfterWrite(
          (action.onSuccess ?? []).filter((next) => next.type !== 'write' && !isAuthAction(next)),
          afterWrite({ result: written }),
          resolveOptionsRef.current
        )
        for (const next of onSuccess) dispatchRef.current?.(next)
        return { ok: true, record: written }
      }
      // The visitor stopped it (`cancelWrite`): nothing was written and nothing went wrong.
      if (writeWasCancelled(result.error)) {
        if (sk?.reason) put(sk.reason, 'cancelled')
        return { ok: false, reason: 'cancelled' }
      }
      if (sk?.error) put(sk.error, true)
      if (sk?.reason) put(sk.reason, writeFailureReason(result.error))
      if (sk?.fields) put(sk.fields, writeFailureFields(result.error))
      const detail = writeFailureDetail(result.error)
      if (sk?.detail) put(sk.detail, detail)
      console.warn(`[surface] write to "${action.sourceId}" failed: ${detail}`)
      // A write that fails must never be silent: tell the host page, which shows one notice with "retry" (the page's own status keys still drive any form).
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('pw-write-failed', { detail: { sourceId: action.sourceId, op: action.op, reason: writeFailureReason(result.error), detail, ...(refusal && id === undefined ? {} : { retry: () => void runWriteRef.current?.(id !== undefined ? { ...action, id } : action) }) } })
        )
      }
      // `onError`, the mirror of `onSuccess`: page actions run in order once
      // the write has failed, after its status keys are written, and a string
      // that reads `state` is read then (`{{state.reason}}` is this failure's).
      // No `write` or `auth:*` among them.
      const onError = resolveAfterWrite(
        (action.onError ?? []).filter((n) => n.type !== 'write' && !isAuthAction(n)),
        afterWrite({}),
        resolveOptionsRef.current
      )
      for (const next of onError) dispatchRef.current?.(next)
      return { ok: false, reason: writeFailureReason(result.error), fields: writeFailureFields(result.error), detail }
    },
    [writeRecord, setStateValue, fetchAllSources, heldRecordId, readsOneRecordSource]
  )
  runWriteRef.current = runWrite

  // A FILE THROUGH A CONNECTION (`download`): fetched with the visitor's token
  // by the connection that serves it, saved from a blob under the name the
  // server gave it. A failure is never silent: the page's `errorKey` and the
  // console say why.
  const connectionsLive = React.useRef(connections)
  connectionsLive.current = connections
  const runDownload = React.useCallback(
    async (action: DownloadAction) => {
      if (action.loadingKey) setStateValue(action.loadingKey, true)
      if (action.errorKey) setStateValue(action.errorKey, '')
      const fail = (reason: string): void => {
        if (action.errorKey) setStateValue(action.errorKey, reason)
        console.warn(`[surface] download "${action.path}" through "${action.connection}" failed: ${reason}`)
      }
      try {
        const engines = connectionsLive.current?.engines
        const engine = engines && engines.getStatus(action.connection).state !== 'unregistered' ? await engines.resolve(action.connection) : null
        if (!engine) return fail(`the connection "${action.connection}" is not connected`)
        if (!isFileDownloader(engine)) return fail(`the connection "${action.connection}" cannot download files`)
        const file = await engine.download(action.path)
        if (!file.success) return fail(file.error)
        saveBlob(file.blob, file.filename ?? (action.filename ? safeFileName(action.filename) : undefined) ?? 'download')
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err))
      } finally {
        if (action.loadingKey) setStateValue(action.loadingKey, false)
      }
    },
    [setStateValue]
  )

  // A CAPABILITY'S ACTION (`capability`, 5.0): run by the module the build
  // shipped under that namespace. Its result goes to `resultKey` and to
  // `onSuccess` as `result`; a failure is never silent: `errorKey` and the
  // console say why. On an inert page it is not run.
  const capabilityAborts = React.useRef(new AbortController())
  React.useEffect(() => () => capabilityAborts.current.abort(), [])
  const runCapability = React.useCallback(
    async (action: CapabilityRunAction) => {
      if (interactionMode === 'inert') return
      if (action.loadingKey) setStateValue(action.loadingKey, true)
      if (action.errorKey) setStateValue(action.errorKey, '')
      const fail = (reason: string): void => {
        if (action.errorKey) setStateValue(action.errorKey, reason)
        console.warn(`[surface] capability action "${action.capability}.${action.action}" failed: ${reason}`)
      }
      try {
        const capabilities = capabilityScope ?? PAGE_CAPABILITIES
        const fn = capabilities.action(action.capability, action.action)
        if (!fn) return fail(capabilities.has(action.capability) ? `the capability "${action.capability}" has no action "${action.action}"` : `no capability "${action.capability}" is on this page`)
        const value = await fn({ ...(action.input ?? {}) }, { signal: capabilityAborts.current.signal, ...(locale ? { locale } : {}), interactive: true })
        // Only JSON reaches the page.
        const result = value === undefined ? null : (JSON.parse(JSON.stringify(value)) as unknown)
        if (action.resultKey) setStateValue(action.resultKey, result)
        const onSuccess = resolveAfterWrite(
          (action.onSuccess ?? []).filter((next) => next.type !== 'write' && next.type !== 'capability' && !isAuthAction(next)),
          {
            ...expressionDataRef.current,
            // Its resultKey is set: read as set, though the state has not taken it yet.
            ...(action.resultKey ? { state: { ...((expressionDataRef.current['state'] as Record<string, unknown> | undefined) ?? {}), [action.resultKey]: result } } : {}),
            result,
          },
          resolveOptionsRef.current
        )
        for (const next of onSuccess) dispatchRef.current?.(next)
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err))
      } finally {
        if (action.loadingKey) setStateValue(action.loadingKey, false)
      }
    },
    [setStateValue, interactionMode, locale, capabilityScope]
  )

  // The page's address (render/address.ts): its declared `urlState` keys are
  // written back there, and a record source that finds nothing says so.
  const ownAddress = React.useMemo(() => hostAddress ?? documentAddress(), [hostAddress])
  const urlState = React.useMemo(() => extractPersistenceSeeds({ capabilities }).urlState, [capabilities])
  useUrlStateSync(urlState, surfaceState, ownAddress, interactionMode)
  const sessionKeys = React.useMemo(() => extractPersistenceSeeds({ capabilities }).sessionState, [capabilities])
  const session = (rendererProps as { session?: SurfaceSessionState }).session
  useSessionStateSync(sessionKeys, surfaceState, session, interactionMode, (key) =>
    initialState && VISITOR_KEYS.get(initialState)?.has(key) ? initialState[key] : undefined
  )
  // A state action on a session key is ALSO written to the session at once,
  // not only after the next render: an action list that empties the basket
  // and then leaves the page (`navigate`, a form's redirect) unmounts the
  // page before that render, and the old basket would come back. The base is
  // the session's own value, so two adds in one tick both land.
  const surfaceStateRef = React.useRef(surfaceState)
  surfaceStateRef.current = surfaceState
  const persistNow = React.useCallback(
    (action: SurfaceAction) => {
      if (!session || interactionMode === 'inert' || !sessionKeys) return
      if (action.type !== 'setState' && action.type !== 'addToState' && action.type !== 'removeFromState') return
      if (!sessionKeys.includes(action.key)) return
      const stored = session.read()
      const current = action.key in stored ? stored[action.key] : surfaceStateRef.current[action.key]
      const next = stateValueAfter(action, current)
      if (next !== current) session.write({ [action.key]: next })
    },
    [session, interactionMode, sessionKeys]
  )
  // NOT-FOUND IS REPORTED TO THE HOST'S ADDRESS, not the document fallback.
  //
  // When the host omits `address` (e.g. the runner's hydrating render, which
  // must start without an address seed so the HTML is adopted cleanly), the
  // guard `!address` inside `useNotFoundReport` suppresses both the premature
  // not-found call AND the `reported` flag — leaving the flag clear so the
  // real address, once it arrives in the post-hydration update, can still
  // report a genuinely missing record. Using `ownAddress` here (the
  // documentAddress() fallback) would call a no-op `notFound()` AND set
  // `reported = true`, permanently silencing the real report.
  useNotFoundReport(dataSources, pageScope, hostAddress, interactionMode)

  // The props each block's manifest declares `bindable: false` stay as
  // written; the descriptors the host handed the renderer carry them.
  const { blocks: descriptors } = useDynamicBlocks()
  const literalProps = React.useMemo(() => literalPropsOf(descriptors.values()), [descriptors])
  const boundFrom = React.useMemo(() => boundFromOf(descriptors.values()), [descriptors])
  const booleanProps = React.useMemo(() => booleanPropsOf(descriptors.values()), [descriptors])
  const stateSeeds = React.useMemo(() => stateSeedsOf(descriptors.values()), [descriptors])

  // Resolve expressions in blocks
  // THE TIME KEPT CURRENT (5.3): a page whose blocks read `now()` or
  // `today()` resolves them again at every minute (and so at midnight), and
  // only such a page. Not while it is drawn with a fixed clock (the first
  // frame's, which the update after hydration replaces).
  const readsClock = React.useMemo(() => /\b(?:now|today)\s*\(/.test(JSON.stringify(blocks ?? [])), [blocks])
  const [minuteTick, setMinuteTick] = React.useState(0)
  React.useEffect(() => {
    if (!readsClock || fixedClock !== undefined || interactionMode === 'inert' || typeof window === 'undefined') return
    let interval: ReturnType<typeof setInterval> | undefined
    const first = setTimeout(() => {
      setMinuteTick((t) => t + 1)
      interval = setInterval(() => setMinuteTick((t) => t + 1), 60_000)
    }, 60_000 - (Date.now() % 60_000) + 50)
    return () => {
      clearTimeout(first)
      if (interval) clearInterval(interval)
    }
  }, [readsClock, fixedClock, interactionMode])
  const resolvedBlocks = React.useMemo(
    () =>
      resolveBlockExpressions(blocks as Block[], expressionData, wordHelpers, {
        literalProps,
        boundFrom,
        booleanProps,
        stateSeeds,
        ...(linkHref ? { linkHref } : {}),
        ...(locale ? { locale } : {}),
        ...(capabilityScope ? { capabilityScope } : {}),
      }),
    // minuteTick: the clock moved (readsClock)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blocks, expressionData, linkHref, literalProps, boundFrom, booleanProps, stateSeeds, locale, wordHelpers, capabilityScope, minuteTick]
  )

  // Shared action dispatcher. `values` are the fields of the form whose
  // submit fired the action — an `auth:*` action hands them to the host.
  const dispatchAction = React.useCallback(
    (action: SurfaceAction, values?: Readonly<Record<string, unknown>>): unknown => {
      return executeSurfaceAction({
        persistNow, setStateValue, addToStateList, removeFromStateList, refreshSource, fetchAllSources,
        navigate: (url, target) => {
          // Give the host a chance to handle this in place first (a connected
          // preview swapping to a sibling page) — unless `target: "_top"` asks
          // for the document load: the host's in-place swap keeps the old
          // document's head and policy, a load does not.
          if (target !== '_top' && onNavigateAction?.(url)) return
          if (isSafeNavigateUrl(url)) window.location.assign(url)
          else console.warn('[surface] blocked unsafe navigate URL:', url)
        },
        cancelWrite, runWrite, runDownload, runCapability,
        runBrowser: (a) => runBrowserAction(a, setStateValue),
        performAuth: (authAction, formValues) => performAuthAction(auth, authAction, formValues),
      }, action, values)
    },
    [persistNow, setStateValue, addToStateList, removeFromStateList, refreshSource, fetchAllSources, onNavigateAction, cancelWrite, runWrite, runDownload, runCapability, auth]
  )
  dispatchRef.current = dispatchAction


  /**
   * ONE ACTION, AWAITED (`ctx.perform`, 5.0.1): what a block's payload action
   * runs, without the event (no behavior fires), resolved when it finished.
   * A write resolves to its outcome; an action that is no surface action, or
   * any on a page drawn inert, to `refused`.
   */
  const perform = React.useCallback<SurfacePerform>(
    async (value) => {
      const named = typeof value === 'object' && value !== null && !Array.isArray(value) ? blockActionsOf(value) : []
      const action = named[0]
      if (interactionMode === 'inert' || !action) return REFUSED
      try {
        const ran = dispatchAction(action)
        if (action.type === 'write') return (await ran) as BlockActionOutcome
        await ran
        return { ok: true }
      } catch (err) {
        return { ok: false, reason: 'error', detail: err instanceof Error ? err.message : String(err) }
      }
    },
    [interactionMode, dispatchAction]
  )

  /**
   * A BEHAVIOR'S ACTIONS ARE RESOLVED AT DISPATCH, against the page scope as
   * it is when the event fires: `{ navigate, url: "/dish?id={{state.dish}}" }`
   * goes to that dish, `{ setState, value: "{{state.count + 1}}" }` writes the
   * number. They used to pass as written, so the braces went into the URL and
   * into state. A block's own `action` prop needs none of this: it is
   * resolved with the block's other props (inside a repeat, per row).
   */
  //
  // A behavior on a block drawn for a row of a `repeat` reads that row as the
  // block's props do: `item` and `index` (rowScopeOf). Outside a repeat
  // neither is in scope.
  const resolveBehaviorAction = React.useCallback(
    (action: SurfaceAction, row: RowScope | undefined, state?: Record<string, unknown>): SurfaceAction =>
      resolveValueIn(
        action,
        {
          ...expressionDataRef.current,
          ...(state ? { state } : {}),
          ...(row ? { item: row.item, index: row.index } : {}),
        },
        {
          ...(linkHref ? { linkHref } : {}),
          ...(locale ? { locale } : {}),
          ...(capabilityScope ? { capabilityScope } : {}),
          helpers: wordHelpers,
        }
      ) as SurfaceAction,
    [linkHref, locale, wordHelpers, capabilityScope]
  )

  // A CONDITION THAT TURNS TRUE (`event: "when:true"`, 5.3): its actions run
  // once per change from false to true of its `when`, read against the page
  // as it is drawn now. The first reading is the baseline: true when the page
  // opens is no change. A live page only.
  //
  // CLOSED, AND NO CONFUSED DEPUTY. It runs only actions that change nothing
  // outside the page (whenTrueActionAllowed: never a write, a capability,
  // a download, an `auth:*` action or a navigate off the app — the validator
  // refuses them too). The baseline is read only once the page has settled —
  // not while data is held back, not under the first frame's clock, not while
  // who is signed in is pending, not before the first load — and read again,
  // firing nothing, when the page's seeds change (the address's seed after
  // hydration) or another page is drawn.
  const whenSeen = React.useRef(new Map<string, boolean>())
  const whenSeeds = React.useRef<{ initialState: unknown; pageKey: unknown } | null>(null)
  const holdData = (rendererProps as { holdData?: boolean }).holdData === true
  const pageKeyNow = (rendererProps as { pageKey?: string }).pageKey
  const settled = interactionMode !== 'inert' && !holdData && fixedClock === undefined && !(auth !== undefined && authState.pending === true) && initialLoaded
  React.useEffect(() => {
    if (!behaviors) return
    const watched = behaviors.filter((b) => isWhenTrueEvent(b.event) && typeof b.when === 'string')
    if (watched.length === 0) return
    if (!settled) {
      whenSeen.current.clear()
      return
    }
    const seeds = whenSeeds.current
    const reseeded = seeds !== null && (seeds.initialState !== initialState || seeds.pageKey !== pageKeyNow)
    whenSeeds.current = { initialState, pageKey: pageKeyNow }
    if (reseeded) whenSeen.current.clear()
    for (const b of watched) {
      const now = Boolean(resolveValueIn(b.when as string, expressionData, { ...(locale ? { locale } : {}), ...(capabilityScope ? { capabilityScope } : {}), helpers: wordHelpers }))
      const before = whenSeen.current.get(b.id)
      whenSeen.current.set(b.id, now)
      if (before === false && now) {
        const allowed = b.actions.filter(whenTrueActionAllowed)
        void runActionsInOrder(allowed.map((action) => resolveBehaviorAction(action, undefined)), (a) => dispatchRef.current?.(a))
      }
    }
  }, [behaviors, expressionData, settled, initialState, pageKeyNow, locale, wordHelpers, capabilityScope, resolveBehaviorAction])

  // Event interceptor
  const handleEvent = React.useCallback(
    (event: SurfaceEvent) => {
      // Inert (editor/preview): skip block-dispatched surface actions (state
      // mutations / data refreshes) so the surface doesn't mutate its own state
      // while authoring. `onEvent` is a pure notification and STILL fires below
      // — only the real data side-effects are gated.
      if (interactionMode !== 'inert') {
        // Check if the event payload contains a surface action
        const payload = event.payload as Record<string, unknown> | undefined
        const action = payload?.action

        // One action, or a list run in order (like a block's `action` prop):
        // a write in it is awaited, and the list stops at the first write
        // that fails (runActionsInOrder). A value that is no action, or a
        // list holding one that is not, is said once in the console instead
        // of vanishing. (A string is a form's submit address, not an action.)
        // THE STATE A BEHAVIOUR SEES is the page's AFTER the event's own state
        // writes (its `payload.action` setState / addToState / removeFromState):
        // a behaviour on `table:sort` read the order from before the press.
        let stateAfterEvent: Record<string, unknown> | undefined
        if (typeof action === 'object' && action !== null) {
          for (const a of blockActionsOf(action)) {
            const t = (a as { type?: unknown }).type
            const key = (a as { key?: unknown }).key
            if ((t !== 'setState' && t !== 'addToState' && t !== 'removeFromState') || typeof key !== 'string') continue
            stateAfterEvent ??= { ...((expressionDataRef.current['state'] as Record<string, unknown> | undefined) ?? {}) }
            stateAfterEvent[key] = t === 'setState' ? (a as { value?: unknown }).value : stateValueAfter(a as never, stateAfterEvent[key])
          }
        }
        if (typeof action === 'object' && action !== null) {
          const named = blockActionsOf(action)
          const count = Array.isArray(action) ? action.length : 1
          if (named.length < count) {
            console.warn(`[surface] block "${event.blockId}" sent a payload.action that is not a surface action (or a list of them); ${count - named.length} of ${count} ignored`)
          }
          const values = eventValues(event)
          void runActionsInOrder(named, (each) => dispatchAction(each, values))
        }

        const fired = event.type
        if (!isNamespacedEvent(fired)) warnLegacyEvent(fired, event.blockId)

        // A block's own `action` prop (one action or a list, run in order) is
        // what its CLICK does — and only its click. It used to run on every
        // event the block emitted, so a block that also reported hover, focus
        // or a value change would have fired its click action on each of them.
        // Looked up in the RESOLVED tree, so a repeat clone (`id--N`) carries
        // its own row's values.
        const source = findResolvedBlock(resolvedBlocks, event.blockId)
        if (fired === 'block:click') {
          void runActionsInOrder(blockActionsOf(appliedBlockAction(source, descriptors)), (a) => dispatchAction(a))
        }

        // Execute stored behaviors whose trigger matches this canonical event.
        // Not for a SEED (`payload.seed`): a control writing the value it shows
        // into state on mount is not the visitor changing it, and a behaviour
        // that answers a change (back to page one) wiped what the address kept.
        const seeded = (event.payload as { seed?: unknown } | undefined)?.seed === true
        if (behaviors && behaviors.length > 0 && !seeded) {
          for (const b of behaviors) {
            if (canonicalizeEventType(b.event) !== fired) continue
            if (b.targetBlockId && !behaviorTargets(b.targetBlockId, event.blockId)) continue
            // Each resolved at the event, as the page is then; run in order,
            // a write awaited and the first failed write ending the list.
            const row = rowScopeOf(source)
            const values = eventValues(event)
            void runActionsInOrder(
              b.actions.map((action) => resolveBehaviorAction(action, row, stateAfterEvent)),
              (action) => dispatchAction(action, values)
            )
          }
        }
      }

      // Forward to original handler — a pure notification, always fires (the
      // host decides what side-effects, if any, to run).
      onEvent?.(event)
    },
    [interactionMode, onEvent, dispatchAction, resolvedBlocks, descriptors, behaviors, resolveBehaviorAction]
  )

  // The gate's one word is the app's (`ui.loading`), like every word a
  // visitor reads (envelope §2); the engine writes none, so without it the
  // gate is the spinner alone. Read only when the gate is drawn: a page that
  // never shows it is not told it lacks the word.
  const appMessages = useAppMessages()

  // Loading state — 'gate' strategy only (the historical default): the whole
  // block tree is withheld until the first fetch pass settles. 'immediate'
  // skips this and renders the tree at once; unresolved bindings evaluate to
  // undefined and fill in per source (see loadingStrategy prop docs).
  if (!initialLoaded && loadingStrategy !== 'immediate') {
    const loadingLabel = messageOf(appMessages, 'ui.loading', undefined, undefined, locale)
    return (
      <div
        data-surface-loading
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '48px',
          // Theme-tokened with the old hardcoded values as fallbacks, so the
          // gate no longer paints light-theme blue on a dark-themed surface.
          color: 'var(--pw-color-text-muted, #666)',
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div
            style={{
              width: '32px',
              height: '32px',
              border: '3px solid var(--pw-color-border, #e5e7eb)',
              borderTopColor: 'var(--pw-color-primary, #3b82f6)',
              borderRadius: '50%',
              animation: 'spin 0.8s linear infinite',
              margin: '0 auto 12px',
            }}
          />
          {loadingLabel}
        </div>
      </div>
    )
  }

  const resolvedSurface: RenderableSurface = {
    // See the passthrough branch above — same reason, same one-line omission.
    ...(surfaceId !== undefined ? { id: surfaceId } : {}),
    blocks: resolvedBlocks,
    ...(appearance !== undefined ? { appearance } : {}),
    ...(capabilities !== undefined ? { capabilities } : {}),
  }
  return (
    // What is bound right now, for the providers under SurfaceRenderer that
    // must act on it — the form writer decides create-vs-update from the
    // record a source has loaded, and could not see one before this.
    <SurfaceDataContext.Provider value={expressionData}>
      <SurfaceLinkHrefContext.Provider value={linkHref ?? null}>
      <SurfaceCapabilityScopeContext.Provider value={capabilityScope ?? null}>
        {/* A split shell's selection is page state too (`state.<selectionKey>`). */}
        <SurfacePerformContext.Provider value={perform}>
          <SurfaceRenderer surface={resolvedSurface} onEvent={handleEvent} {...rendererProps} onSelection={setStateValue} />
        </SurfacePerformContext.Provider>
      </SurfaceCapabilityScopeContext.Provider>
      </SurfaceLinkHrefContext.Provider>
    </SurfaceDataContext.Provider>
  )
}

// ============================================================
// HELPERS
// ============================================================

/**
 * Find the action prop of a block by ID in the resolved block tree.
 */
function findResolvedBlock(blocks: readonly Block[], blockId: string): Block | undefined {
  for (const block of blocks) {
    if (block.id === blockId) return block
    if (block.children) {
      const found = findResolvedBlock(block.children, blockId)
      if (found) return found
    }
  }
  return undefined
}

/**
 * THE ACTION A CLICK DISPATCHES IS THE ONE THE BLOCK RENDERED WITH.
 *
 * A block renders with its manifest's declarations applied — the default
 * filled in when the receipt leaves `action` out, a value coerced to its
 * shape (block-props.ts). The click read the receipt's raw `action`, so a
 * button drawn with its declared default action did nothing, and a coerced
 * value was dispatched uncoerced. Both read the applied props now.
 */
export function appliedBlockAction(
  block: Block | undefined,
  descriptors: ReadonlyMap<string, DynamicBlockDescriptor>
): unknown {
  if (!block) return undefined
  const declared = descriptors.get(block.type)?.definition?.props
  return applyBlockProps(block.props ?? {}, declared).action
}
