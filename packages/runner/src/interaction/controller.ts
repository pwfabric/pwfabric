import type {
  AppInteraction, InteractionDescriptor, InteractionField, InteractionInputSchema, InteractionObject,
  InteractionRequest, InteractionResult, InteractionSnapshot, InteractionValue,
} from '@pwfabric/contracts'

export interface InteractionOptions {
  /** Explicit allow-list of page ids for the built-in navigation operation. */
  readonly allowBlock?: (id: string) => boolean
  readonly pages?: readonly string[]
  /** A trusted host decision, not a model instruction. Deny by default. */
  readonly authorize: (action: InteractionDescriptor, input: InteractionObject) => boolean | Promise<boolean>
  /** Must be synchronous and safe to call repeatedly. Applies to discovery as well. */
  readonly discover: (action: InteractionDescriptor) => boolean
  /** Required for every write. Implement using a trusted host UI, not app text. */
  readonly confirmWrite?: (action: InteractionDescriptor, input: InteractionObject) => boolean | Promise<boolean>
}
/** What a handler learns about the call besides its input: the write's idempotency key, to hand the backend. */
export interface InteractionCall { readonly key?: string }
export type InteractionHandler = (input: InteractionObject, signal: AbortSignal, onCommit?: (publish: () => void) => void, call?: InteractionCall) => InteractionValue | Promise<InteractionValue>
/**
 * `accept` checks an input beyond its schema (a value's form, say): a refusal is
 * `invalid_input`, and the call stops there. It must be synchronous and pure.
 */
export interface RegisterOptions { readonly accept?: (input: InteractionObject) => boolean }
export type RegisterInteraction = (descriptor: InteractionDescriptor, handler: InteractionHandler, options?: RegisterOptions) => () => void
export interface InteractionController extends AppInteraction {
  project(id: string, content: InteractionObject): () => void
  subscribe(listener: (revision: number) => void): () => void
  register: RegisterInteraction
  invalidate(): void
  dispose(): void
}
const forbidden = new Set(['__proto__', 'prototype', 'constructor'])
const name = /^[a-z][a-z0-9_]{0,63}$/
const fieldName = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/
const KEY = /^[A-Za-z0-9_.:-]{1,128}$/
const MAX_KEYS = 256
const fail = (code: Extract<InteractionResult, {ok:false}>['code']): InteractionResult => ({ ok: false, code })
function plain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}
/** Bounded JSON clone. Rejects live objects, functions and cycles. Hosts must separately redact sensitive values. */
function copyJson(value: unknown, depth = 0, budget = { nodes: 0, chars: 0 }): InteractionValue {
  if (++budget.nodes > 10000 || depth > 16) throw new Error('limit')
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    budget.chars += value.length
    if (budget.chars > 131072) throw new Error('limit')
    return value
  }
  if (Array.isArray(value)) return value.map(v => copyJson(v, depth + 1, budget))
  if (!plain(value)) throw new Error('not JSON')
  const out: Record<string, InteractionValue> = Object.create(null)
  for (const [key, val] of Object.entries(value)) {
    if (forbidden.has(key)) throw new Error('unsafe key')
    budget.chars += key.length
    if (budget.chars > 131072) throw new Error('limit')
    out[key] = copyJson(val, depth + 1, budget)
  }
  return out
}
function freezeJson<T>(v: T): T {
  if (v && typeof v === 'object') {
    for (const x of Object.values(v)) freezeJson(x)
    Object.freeze(v)
  }
  return v
}
function matches(value: unknown, type: unknown): boolean {
  if (type === 'integer') return Number.isSafeInteger(value)
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  return (type === 'string' || type === 'boolean') && typeof value === type
}
const SCALARS = ['string','number','integer','boolean']
/** The most values an array input may declare (and so carry). */
const MAX_ITEMS = 64
const bound = (n: unknown, min: number): n is number => Number.isSafeInteger(n) && (n as number) >= min && (n as number) <= MAX_ITEMS
/** A scalar's or an array's items' `type` and `enum`; `keys` are the keywords it may carry. */
function checkValues(f: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(f).some(k => !keys.includes(k))) throw new Error('unsupported field keyword')
  if (!SCALARS.includes(f['type'] as string)) throw new Error('invalid field')
  const list = f['enum']
  if (list !== undefined && (!Array.isArray(list) || list.length === 0 || !list.every(x => matches(x, f['type'])))) throw new Error('invalid enum')
}
function checkField(f: Record<string, unknown>): void {
  if (f['description'] !== undefined && typeof f['description'] !== 'string') throw new Error('invalid field description')
  if (f['type'] !== 'array') return checkValues(f, ['type','description','enum'])
  // An array (5.0.1): of one scalar type, bounded, one level deep.
  if (Object.keys(f).some(k => !['type','description','items','minItems','maxItems'].includes(k))) throw new Error('unsupported field keyword')
  if (!plain(f['items'])) throw new Error('invalid items')
  checkValues(f['items'], ['type','enum'])
  if (!bound(f['maxItems'], 1)) throw new Error('invalid maxItems')
  if (f['minItems'] !== undefined && (!bound(f['minItems'], 0) || f['minItems'] > f['maxItems'])) throw new Error('invalid minItems')
}
function descriptorOf(d: InteractionDescriptor): InteractionDescriptor {
  const v = copyJson(d) as unknown as InteractionDescriptor
  if (!plain(v) || Object.keys(v).some(k => !['id','description','effect','inputSchema'].includes(k)) || typeof v.id !== 'string' || !name.test(v.id) || forbidden.has(v.id) || typeof v.description !== 'string' || !v.description.trim() || v.description.length > 4000 || !['read','ui','write'].includes(v.effect)) throw new Error('invalid descriptor')
  const s = v.inputSchema
  if (!s || s.type !== 'object' || s.additionalProperties !== false || !plain(s.properties)) throw new Error('invalid schema')
  if (Object.keys(s).some(k => !['type','properties','required','additionalProperties'].includes(k))) throw new Error('unsupported schema keyword')
  for (const [k, f] of Object.entries(s.properties)) {
    if (!fieldName.test(k) || forbidden.has(k) || !plain(f)) throw new Error('invalid field')
    checkField(f)
  }
  if (s.required !== undefined && (!Array.isArray(s.required) || !s.required.every(k => typeof k === 'string' && Object.hasOwn(s.properties,k)) || new Set(s.required).size !== s.required.length)) throw new Error('invalid required')
  return freezeJson(v)
}
/** Whether one value fits its declared field: its type and enum; an array, its bounds and each item. */
function fits(v: unknown, f: InteractionField): boolean {
  if (f.type !== 'array') return matches(v, f.type) && (!f.enum || f.enum.some(x => x === v))
  if (!Array.isArray(v) || v.length > f.maxItems || v.length < (f.minItems ?? 0)) return false
  const items = f.items
  return v.every(x => matches(x, items.type) && (!items.enum || items.enum.some(e => e === x)))
}
function inputOf(schema: InteractionInputSchema, raw: unknown): InteractionObject {
  const input = copyJson(raw)
  if (!plain(input)) throw new Error('object required')
  for (const k of schema.required ?? []) if (!Object.hasOwn(input,k)) throw new Error('required')
  for (const [k,v] of Object.entries(input)) {
    const f = schema.properties[k]
    if (!Object.hasOwn(schema.properties,k) || !f || !fits(v,f)) throw new Error('field')
  }
  return freezeJson(input as InteractionObject)
}
/** The input as text to compare: its members sorted, since their order means nothing (its values hold no objects). */
const inputText = (input: InteractionObject): string => JSON.stringify(Object.keys(input).sort().map(k => [k, input[k]]))
/** Scoped to one live app. No transport, no DOM scraping, no raw action injection. */
export function createInteractionController(instanceId: string, options: InteractionOptions, context: () => { page: string | null; available: boolean }): InteractionController {
  const actions = new Map<string, { descriptor: InteractionDescriptor; handler: InteractionHandler; accept?: (input: InteractionObject) => boolean }>()
  let revision = 0
  let disposed = false
  let active: AbortController | null = null
  const listeners = new Set<(revision: number) => void>()
  const projections = new Map<string, InteractionObject>()
  let scheduled = false
  const invalidate = (): void => {
    revision++
    active?.abort()
    if (!scheduled && listeners.size) {
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        for (const listener of listeners) {
          try { listener(revision) } catch { listeners.delete(listener) }
        }
      })
    }
  }
  const available = (): boolean => !disposed && context().available
  const discover = (d: InteractionDescriptor): boolean => { try { return options.discover(d) === true } catch { return false } }
  // Completed keyed writes: action id + key → its input and result. Bounded; cleared on dispose.
  const completed = new Map<string, { input: string; result: InteractionResult }>()
  const remember = (keyed: string | undefined, input: string, result: InteractionResult): InteractionResult => {
    if (!keyed) return result
    completed.delete(keyed)
    completed.set(keyed, { input, result })
    if (completed.size > MAX_KEYS) completed.delete(completed.keys().next().value as string)
    return result
  }
  return {
    subscribe(listener) {
      if (!disposed) listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    project(id, content) {
      if (disposed || projections.has(id) || forbidden.has(id)) throw new Error('invalid projection')
      const value = freezeJson(copyJson(content)) as InteractionObject
      projections.set(id, value)
      invalidate()
      return () => { if (projections.delete(id)) invalidate() }
    },
    register(descriptor, handler, extra) {
      if (disposed) throw new Error('disposed')
      const d = descriptorOf(descriptor)
      if (actions.has(d.id)) throw new Error('duplicate interaction')
      const accept = extra?.accept
      const item = { descriptor: d, handler, ...(typeof accept === 'function' ? { accept } : {}) }
      actions.set(d.id,item)
      invalidate()
      return () => { if (actions.get(d.id) === item) { actions.delete(d.id); invalidate() } }
    },
    observe(): InteractionSnapshot {
      const ctx = context()
      return { protocol: '1.0', content: !disposed && ctx.available ? Object.fromEntries(projections) : {}, instanceId, revision, page: !disposed && ctx.available ? ctx.page : null,
        actions: !disposed && ctx.available ? [...actions.values()].map(a => a.descriptor).filter(discover) : [] }
    },
    async invoke(req: InteractionRequest): Promise<InteractionResult> {
      if (!available()) return fail('unavailable')
      if (!req || req.revision !== revision) return fail('stale')
      if (active) return fail('busy')
      const item = actions.get(req.id)
      if (!item || !discover(item.descriptor)) return fail('denied')
      let input: InteractionObject
      try {
        input = inputOf(item.descriptor.inputSchema, req.input)
        if (item.accept && item.accept(input) !== true) return fail('invalid_input')
      } catch { return fail('invalid_input') }
      // Idempotency (writes): a completed write retried with its key returns its first result.
      const key = req.key
      if (key !== undefined && (typeof key !== 'string' || !KEY.test(key))) return fail('invalid_input')
      const keyed = key !== undefined && item.descriptor.effect === 'write' ? `${item.descriptor.id}\u0000${key}` : undefined
      const inputJson = inputText(input)
      if (keyed) {
        const prior = completed.get(keyed)
        if (prior) {
          if (prior.input !== inputJson) return fail('invalid_input')
          if (prior.result.ok || prior.result.code === 'failed') return prior.result
        }
      }
      const current = revision
      const startedPage = context().page
      const ctl = new AbortController()
      active = ctl
      let ran = false
      const fresh = (): boolean => available() && revision === current && context().page === startedPage && !ctl.signal.aborted && actions.get(req.id) === item && discover(item.descriptor)
      try {
        if (await options.authorize(item.descriptor,input) !== true) return fail('denied')
        if (!fresh()) return fail('stale')
        if (item.descriptor.effect === 'write') {
          if (!options.confirmWrite || await options.confirmWrite(item.descriptor,input) !== true) return fail('denied')
          if (!fresh() || await options.authorize(item.descriptor,input) !== true || !fresh()) return fail('stale')
        }
        let publish: (() => void) | undefined
        ran = true
        const returned = item.handler(input,ctl.signal, callback => {
          if (publish || typeof callback !== 'function') throw Error('invalid commit')
          publish = callback
        }, key !== undefined ? { key } : {})
        const value = returned && typeof returned === 'object' && 'then' in returned ? await returned : returned
        // A navigation can invalidate its own scope. Return an unknown outcome for side effects, never the prior page's result.
        if (!fresh()) return remember(keyed, inputJson, fail(item.descriptor.effect === 'read' ? 'stale' : 'outcome_unknown'))
        const result = copyJson(value)
        if (publish) {
          if (!fresh()) return remember(keyed, inputJson, fail('outcome_unknown'))
          try { publish() } catch { return remember(keyed, inputJson, fail('outcome_unknown')) }
        }
        return remember(keyed, inputJson, { ok:true, value:freezeJson(result) })
      } catch {
        // A host callback that threw before the handler ran wrote nothing: the key stays unused.
        return ran ? remember(keyed, inputJson, fail('failed')) : fail('failed')
      }
      finally { if (active === ctl) active = null }
    },
    invalidate,
    dispose() { if (disposed) return; disposed = true; invalidate(); listeners.clear(); projections.clear(); actions.clear(); completed.clear() },
  }
}
