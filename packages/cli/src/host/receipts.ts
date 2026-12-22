/**
 * Pages, pointed at the local host's records.
 *
 * A receipt declares its data as `entity` sources; one with no `connector` is
 * the app's own records of its `entityType` (data-protocol §2.2). A publisher
 * that hosts the app's records MAY rewrite such a source into a `rest` source
 * against its record endpoints, and that is what this does for every source
 * whose `entityType` the app declares — so a page reads its records here
 * whether or not the app has a door to state an `apiBase` in `auth.json`:
 *
 *   list       → { kind: "rest", method: "GET", endpoint: "<base>/records/<T>",
 *                  authProviderRef: "<base>", returns: "data", serverQuery: true, query? }
 *   aggregate  → the same, at "<base>/records/<T>/count" (a plain count) or
 *                "<base>/records/<T>/aggregate?fn=&field=&filter=", so the
 *                bound value is `{ fn, field?, value, count }` exactly as an
 *                entity aggregate binds it.
 *   recordId   → { kind: "rest", method: "GET", endpoint: "<base>/records/<T>",
 *                  recordId, authProviderRef: "<base>", returns: "data" }: ONE
 *                record, read by the runtime at "<endpoint>/<encoded id>" and
 *                bound as the object, not a list.
 *
 * `authProviderRef` equal to the base is what makes the runner attach the
 * visitor's session as a bearer token (session-protocol §7). Sources that name
 * a connector, or a type the app does not declare, are left as written.
 *
 * The runner applies the same rewrite itself when it knows the app's API base
 * (`@pwfabric/runner` `ownRecordsReceipt`). The two are not one module because
 * runner.js ships as a single browser file this Node host must not load; the
 * runner's `own-records.test.ts` pins both to the same output.
 */

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

const isPersistence = (c: unknown): boolean =>
  isObject(c) && (c.capability === 'persistence' || c.capability === 'platform/persistence')

function rewriteSource(source: unknown, base: string, declared: ReadonlySet<string>): unknown {
  if (!isObject(source) || source.kind !== 'entity') return source
  const type = source.entityType
  if (typeof type !== 'string' || !declared.has(type) || (typeof source.connector === 'string' && source.connector)) {
    return source
  }
  const collection = `${base}/records/${encodeURIComponent(type)}`
  // ONE RECORD BY ID (`recordId`, data-protocol §2.2): the collection address
  // and the id, which the runtime resolves, percent-encodes once and asks as
  // `GET <endpoint>/<id>`; an empty id leaves the source idle. It binds the
  // record object and the host judges it by the `view` grant, not `list`. The
  // list members (`query`, `aggregate`, `serverQuery`) have no meaning here.
  if (source.recordId !== undefined) {
    const { entityType: _t, connector: _c, aggregate: _a, query: _q, serverQuery: _s, ...one } = source
    return { ...one, kind: 'rest', method: 'GET', endpoint: collection, authProviderRef: base, returns: 'data' }
  }
  const { entityType: _t, connector: _c, aggregate, ...rest } = source
  let endpoint = collection
  if (isObject(aggregate)) {
    const fn = typeof aggregate.fn === 'string' ? aggregate.fn : 'count'
    const field = typeof aggregate.field === 'string' && aggregate.field ? aggregate.field : undefined
    const groupBy = typeof aggregate.groupBy === 'string' && aggregate.groupBy ? aggregate.groupBy : undefined
    const params = new URLSearchParams()
    if (fn !== 'count' || field || groupBy) {
      params.set('fn', fn)
      if (field) params.set('field', field)
      if (groupBy) params.set('groupBy', groupBy)
    }
    if (isObject(aggregate.filter)) params.set('filter', JSON.stringify(aggregate.filter))
    const route = fn === 'count' && !field && !groupBy ? 'count' : 'aggregate'
    const qs = params.toString()
    endpoint = `${collection}/${route}${qs ? `?${qs}` : ''}`
  }
  // An aggregate keeps its `aggregate`: it binds `{ fn, field?, value, count }`, not a list (data-protocol §2.3).
  // A list is read with its query applied by the server (data-protocol §3.1):
  // the host answers a page of a collection that may hold thousands.
  return {
    ...rest,
    kind: 'rest',
    method: 'GET',
    endpoint,
    authProviderRef: base,
    returns: 'data',
    ...(isObject(aggregate) ? { aggregate } : { serverQuery: true }),
  }
}

/** A copy of `receipt` whose declared entity sources read from `base`. Non-mutating. */
export function rewriteEntitySources(receipt: Json, base: string, declared: ReadonlySet<string>): Json {
  const caps = receipt.capabilities
  if (!Array.isArray(caps)) return receipt
  return {
    ...receipt,
    capabilities: caps.map((cap) => {
      if (!isPersistence(cap)) return cap
      const c = cap as Json
      const config = isObject(c.config) ? c.config : undefined
      if (!config || !Array.isArray(config.dataSources)) return cap
      return {
        ...c,
        config: { ...config, dataSources: config.dataSources.map((s) => rewriteSource(s, base, declared)) },
      }
    }),
  }
}
