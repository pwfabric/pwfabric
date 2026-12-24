import { describe, expect, it, vi } from 'vitest'
import type { InteractionDescriptor } from '@pwfabric/contracts'
import { createInteractionController, type InteractionOptions } from './controller.js'
import { createMcpToolAdapter } from './mcp-tools.js'
import { ResourceScope } from './resource-scope.js'

const read: InteractionDescriptor = {
  id: 'count_items',
  description: 'How many items the basket holds',
  effect: 'read',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
}
const write: InteractionDescriptor = {
  id: 'set_quantity',
  description: 'Set the quantity of the plan',
  effect: 'write',
  inputSchema: { type: 'object', properties: { quantity: { type: 'integer', enum: [50, 100, 250] } }, required: ['quantity'], additionalProperties: false },
}

function setup(options: Partial<InteractionOptions> = {}, ctx = { page: 'home' as string | null, available: true }) {
  const state = { ...ctx }
  const c = createInteractionController('app-1', { discover: () => true, authorize: () => true, ...options }, () => state)
  return { c, state }
}

describe('interaction controller', () => {
  it('lists only what the host lets the agent discover, and nothing while the app is not available', () => {
    const { c, state } = setup({ discover: (d) => d.effect === 'read' })
    c.register(read, () => 3)
    c.register(write, () => true)
    expect(c.observe().actions.map((a) => a.id)).toEqual(['count_items'])
    state.available = false
    expect(c.observe()).toMatchObject({ actions: [], page: null, content: {} })
  })

  it('runs a read with the current revision and refuses a stale one', async () => {
    const { c } = setup()
    c.register(read, () => 3)
    const { revision } = c.observe()
    expect(await c.invoke({ id: 'count_items', revision, input: {} })).toEqual({ ok: true, value: 3 })
    expect(await c.invoke({ id: 'count_items', revision: revision - 1, input: {} })).toEqual({ ok: false, code: 'stale' })
  })

  it('is deny-by-default: an undiscoverable or unauthorized action is denied', async () => {
    const a = setup({ discover: () => false })
    a.c.register(read, () => 3)
    expect(await a.c.invoke({ id: 'count_items', revision: a.c.observe().revision, input: {} })).toEqual({ ok: false, code: 'denied' })
    const b = setup({ authorize: () => false })
    b.c.register(read, () => 3)
    expect(await b.c.invoke({ id: 'count_items', revision: b.c.observe().revision, input: {} })).toEqual({ ok: false, code: 'denied' })
  })

  it('checks the input against the declared schema', async () => {
    const { c } = setup({ confirmWrite: () => true })
    c.register(write, () => true)
    const revision = c.observe().revision
    for (const input of [{}, { quantity: 75 }, { quantity: '50' }, { quantity: 50, extra: 1 }]) {
      expect(await c.invoke({ id: 'set_quantity', revision, input: input as never })).toEqual({ ok: false, code: 'invalid_input' })
    }
  })

  it('needs a host confirmation for every write', async () => {
    const handler = vi.fn(() => true)
    const none = setup()
    none.c.register(write, handler)
    expect(await none.c.invoke({ id: 'set_quantity', revision: none.c.observe().revision, input: { quantity: 50 } })).toEqual({ ok: false, code: 'denied' })
    expect(handler).not.toHaveBeenCalled()
    const yes = setup({ confirmWrite: () => true })
    yes.c.register(write, handler)
    expect(await yes.c.invoke({ id: 'set_quantity', revision: yes.c.observe().revision, input: { quantity: 50 } })).toEqual({ ok: true, value: true })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('runs one call at a time', async () => {
    const { c } = setup()
    let release!: () => void
    c.register(read, () => new Promise((r) => { release = () => r(1) }))
    const revision = c.observe().revision
    const first = c.invoke({ id: 'count_items', revision, input: {} })
    await Promise.resolve()
    expect(await c.invoke({ id: 'count_items', revision, input: {} })).toEqual({ ok: false, code: 'busy' })
    release()
    expect(await first).toEqual({ ok: true, value: 1 })
  })

  it('reports an unknown outcome when the page changes under a write, and never publishes it', async () => {
    const { c, state } = setup({ confirmWrite: () => true })
    const published = vi.fn()
    c.register(write, (_input, _signal, onCommit) => {
      onCommit?.(published)
      state.page = 'other'
      return true
    })
    expect(await c.invoke({ id: 'set_quantity', revision: c.observe().revision, input: { quantity: 100 } })).toEqual({ ok: false, code: 'outcome_unknown' })
    expect(published).not.toHaveBeenCalled()
  })

  it('refuses a malformed descriptor and a duplicate', () => {
    const { c } = setup()
    expect(() => c.register({ ...read, id: 'Bad-Id' }, () => 1)).toThrow()
    expect(() => c.register({ ...read, inputSchema: { ...read.inputSchema, additionalProperties: true } as never }, () => 1)).toThrow()
    c.register(read, () => 1)
    expect(() => c.register(read, () => 1)).toThrow('duplicate')
  })

  it('returns only plain JSON: a live object in a result fails the call', async () => {
    const { c } = setup()
    c.register(read, () => new Map() as never)
    expect(await c.invoke({ id: 'count_items', revision: c.observe().revision, input: {} })).toEqual({ ok: false, code: 'failed' })
  })

  it('is unavailable after dispose', async () => {
    const { c } = setup()
    c.register(read, () => 1)
    const revision = c.observe().revision
    c.dispose()
    expect(await c.invoke({ id: 'count_items', revision, input: {} })).toEqual({ ok: false, code: 'unavailable' })
    expect(c.observe().actions).toEqual([])
  })
})

describe('tool projection', () => {
  it('lists the discoverable actions as tools and calls them at a revision', async () => {
    const { c } = setup()
    c.register(read, () => 7)
    const tools = createMcpToolAdapter(c)
    const listed = tools.listTools()
    expect(listed.tools).toEqual([{ name: 'count_items', description: read.description, inputSchema: read.inputSchema }])
    const out = await tools.callTool('count_items', {}, listed.revision)
    expect(out.isError).toBe(false)
    expect(JSON.parse(out.content[0]?.text ?? '')).toEqual({ ok: true, value: 7 })
  })
})

describe('ResourceScope', () => {
  it('cleans up in reverse order once, and goes on past a disposer that throws', () => {
    const order: string[] = []
    const scope = new ResourceScope()
    scope.add(() => order.push('a'))
    scope.add(() => { throw new Error('b') })
    scope.add(() => order.push('c'))
    const failures = scope.close()
    expect(order).toEqual(['c', 'a'])
    expect(failures).toHaveLength(1)
    expect(scope.close()).toEqual([])
    expect(scope.abort.signal.aborted).toBe(true)
    const late = vi.fn()
    scope.add(late)
    expect(late).toHaveBeenCalledTimes(1)
  })
})

describe('idempotent writes (key)', () => {
  const save: InteractionDescriptor = {
    id: 'save_order',
    description: 'Save the order',
    effect: 'write',
    inputSchema: { type: 'object', properties: { qty: { type: 'integer' } }, required: ['qty'], additionalProperties: false },
  }

  it('a completed write retried with its key is not run again: the first result comes back', async () => {
    const { c } = setup({ confirmWrite: () => true })
    let runs = 0
    c.register(save, () => ({ order: ++runs }))
    const revision = c.observe().revision
    const first = await c.invoke({ id: 'save_order', revision, input: { qty: 2 }, key: 'k-1' })
    const again = await c.invoke({ id: 'save_order', revision, input: { qty: 2 }, key: 'k-1' })
    expect(first).toEqual({ ok: true, value: { order: 1 } })
    expect(again).toEqual(first)
    expect(runs).toBe(1)
    // Another key is another write.
    expect(await c.invoke({ id: 'save_order', revision, input: { qty: 2 }, key: 'k-2' })).toEqual({ ok: true, value: { order: 2 } })
  })

  it('the same key with another input is refused', async () => {
    const { c } = setup({ confirmWrite: () => true })
    c.register(save, () => true)
    const revision = c.observe().revision
    await c.invoke({ id: 'save_order', revision, input: { qty: 2 }, key: 'k' })
    expect(await c.invoke({ id: 'save_order', revision, input: { qty: 3 }, key: 'k' })).toEqual({ ok: false, code: 'invalid_input' })
  })

  it('after outcome_unknown the retry runs, and the handler gets the same key for its backend', async () => {
    const { c, state } = setup({ confirmWrite: () => true })
    const keys: (string | undefined)[] = []
    let lose = true
    c.register(save, (_input, _signal, _commit, call) => {
      keys.push(call?.key)
      if (lose) { lose = false; state.page = 'elsewhere' }
      return true
    })
    const first = await c.invoke({ id: 'save_order', revision: c.observe().revision, input: { qty: 1 }, key: 'retry-me' })
    expect(first).toEqual({ ok: false, code: 'outcome_unknown' })
    state.page = 'home'
    const second = await c.invoke({ id: 'save_order', revision: c.observe().revision, input: { qty: 1 }, key: 'retry-me' })
    expect(second).toEqual({ ok: true, value: true })
    expect(keys).toEqual(['retry-me', 'retry-me'])
  })

  it('the same input with its members in another order is the same input', async () => {
    const { c } = setup({ confirmWrite: () => true })
    let runs = 0
    c.register({ ...save, inputSchema: { ...save.inputSchema, properties: { qty: { type: 'integer' }, tags: { type: 'array', items: { type: 'string' }, maxItems: 3 } } } }, () => ++runs)
    const revision = c.observe().revision
    const first = await c.invoke({ id: 'save_order', revision, input: { qty: 2, tags: ['a', 'b'] }, key: 'k' })
    expect(await c.invoke({ id: 'save_order', revision, input: { tags: ['a', 'b'], qty: 2 }, key: 'k' })).toEqual(first)
    expect(runs).toBe(1)
    // The order of a list's values is part of the input.
    expect(await c.invoke({ id: 'save_order', revision, input: { qty: 2, tags: ['b', 'a'] }, key: 'k' })).toEqual({ ok: false, code: 'invalid_input' })
  })

  it.each(['authorize', 'confirmWrite'] as const)('a call whose %s threw leaves its key unused: the write never ran', async (callback) => {
    let broken = true
    const { c } = setup({ confirmWrite: () => true, [callback]: () => { if (broken) throw new Error('dialog'); return true } })
    let runs = 0
    c.register(save, () => ++runs)
    const revision = c.observe().revision
    expect(await c.invoke({ id: 'save_order', revision, input: { qty: 2 }, key: 'k' })).toEqual({ ok: false, code: 'failed' })
    expect(runs).toBe(0)
    broken = false
    expect(await c.invoke({ id: 'save_order', revision, input: { qty: 2 }, key: 'k' })).toEqual({ ok: true, value: 1 })
  })

  it('a host callback that throws on a retry keeps the unknown outcome under the key', async () => {
    let broken = false
    const { c, state } = setup({ confirmWrite: () => { if (broken) throw new Error('dialog'); return true } })
    let runs = 0
    c.register(save, () => { if (++runs === 1) state.page = 'elsewhere'; return runs })
    const call = (qty: number) => c.invoke({ id: 'save_order', revision: c.observe().revision, input: { qty }, key: 'k' })
    expect(await call(1)).toEqual({ ok: false, code: 'outcome_unknown' })
    broken = true
    expect(await call(1)).toEqual({ ok: false, code: 'failed' })
    broken = false
    expect(await call(2)).toEqual({ ok: false, code: 'invalid_input' })
    expect(await call(1)).toEqual({ ok: true, value: 2 })
  })

  it('a write whose handler threw stays failed under its key', async () => {
    const { c } = setup({ confirmWrite: () => true })
    let runs = 0
    c.register(save, () => { runs++; throw new Error('backend') })
    const revision = c.observe().revision
    for (let i = 0; i < 2; i++) expect(await c.invoke({ id: 'save_order', revision, input: { qty: 1 }, key: 'k' })).toEqual({ ok: false, code: 'failed' })
    expect(runs).toBe(1)
  })

  it('refuses a malformed key, and ignores keys on reads', async () => {
    const { c } = setup({ confirmWrite: () => true })
    c.register(save, () => true)
    let reads = 0
    c.register(read, () => ++reads)
    const revision = c.observe().revision
    expect(await c.invoke({ id: 'save_order', revision, input: { qty: 1 }, key: 'has space' })).toEqual({ ok: false, code: 'invalid_input' })
    await c.invoke({ id: 'count_items', revision, input: {}, key: 'r' })
    await c.invoke({ id: 'count_items', revision, input: {}, key: 'r' })
    expect(reads).toBe(2)
  })
})

describe('the controller refuses what is not plain, bounded JSON', () => {
  const base = { id: 'act', description: 'Do it', effect: 'read' as const }
  const schema = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ type: 'object', properties, additionalProperties: false, ...extra }) as unknown as InteractionDescriptor['inputSchema']

  it('refuses each malformed descriptor', () => {
    const { c } = setup()
    const bad: unknown[] = [
      { ...base, extra: 1, inputSchema: schema({}) },
      { ...base, id: '__proto__', inputSchema: schema({}) },
      { ...base, description: '  ', inputSchema: schema({}) },
      { ...base, effect: 'delete', inputSchema: schema({}) },
      { ...base, inputSchema: { type: 'object', properties: {}, additionalProperties: true } },
      { ...base, inputSchema: schema({}, { minProperties: 1 }) },
      { ...base, inputSchema: schema({ 'bad name': { type: 'string' } }) },
      { ...base, inputSchema: schema({ a: { type: 'object' } }) },
      { ...base, inputSchema: schema({ a: { type: 'string', pattern: 'x' } }) },
      { ...base, inputSchema: schema({ a: { type: 'string', description: 3 } }) },
      { ...base, inputSchema: schema({ a: { type: 'string', enum: [] } }) },
      { ...base, inputSchema: schema({ a: { type: 'number', enum: ['x'] } }) },
      { ...base, inputSchema: schema({ a: { type: 'string' } }, { required: ['b'] }) },
      { ...base, inputSchema: schema({ a: { type: 'string' } }, { required: ['a', 'a'] }) },
      { ...base, inputSchema: schema({}), description: 'x'.repeat(4001) },
    ]
    for (const d of bad) expect(() => c.register(d as InteractionDescriptor, () => null), JSON.stringify(d).slice(0, 80)).toThrow()
  })

  it('checks each input field: type, enum, required and unknown names', async () => {
    const { c } = setup()
    c.register({ ...base, inputSchema: schema({ n: { type: 'number' }, b: { type: 'boolean' }, s: { type: 'string', enum: ['a', 'b'] } }, { required: ['n'] }) }, () => 'ok')
    const revision = c.observe().revision
    const call = (input: unknown) => c.invoke({ id: 'act', revision, input: input as never })
    expect(await call({ n: 1, b: true, s: 'a' })).toEqual({ ok: true, value: 'ok' })
    for (const input of [{ b: true }, { n: Infinity }, { n: 1, b: 'yes' }, { n: 1, s: 'c' }, { n: 1, z: 1 }, [1], null, { n: 1, ['__proto__']: 1 }]) {
      expect(await call(input), JSON.stringify(input)).toEqual({ ok: false, code: 'invalid_input' })
    }
  })

  it('refuses a too-deep or too-long input, and an unsafe key in a result', async () => {
    const { c } = setup()
    c.register({ ...base, inputSchema: schema({ s: { type: 'string' } }) }, () => JSON.parse('{"__proto__":1}'))
    const revision = c.observe().revision
    expect(await c.invoke({ id: 'act', revision, input: { s: 'x'.repeat(140000) } })).toEqual({ ok: false, code: 'invalid_input' })
    let deep: unknown = 1
    for (let i = 0; i < 20; i++) deep = { s: deep }
    expect(await c.invoke({ id: 'act', revision, input: deep as never })).toEqual({ ok: false, code: 'invalid_input' })
    expect(await c.invoke({ id: 'act', revision, input: {} })).toEqual({ ok: false, code: 'failed' })
  })

  it('a projection is plain and unique, and none is taken after dispose', () => {
    const { c } = setup()
    const off = c.project('basket', { items: 2 })
    expect(() => c.project('basket', { items: 3 })).toThrow()
    expect(() => c.project('__proto__', {})).toThrow()
    expect(c.observe().content).toEqual({ basket: { items: 2 } })
    off()
    off()
    expect(c.observe().content).toEqual({})
    c.dispose()
    c.dispose()
    expect(() => c.project('later', {})).toThrow()
    expect(() => c.register(read, () => null)).toThrow()
  })

  it('a listener that throws is dropped; others still hear each change', async () => {
    const { c } = setup()
    const heard: number[] = []
    c.subscribe(() => { throw new Error('boom') })
    c.subscribe((r) => heard.push(r))
    c.invalidate()
    await Promise.resolve()
    c.invalidate()
    await Promise.resolve()
    expect(heard.length).toBe(2)
  })

  it('a discover rule that throws hides the action', async () => {
    const { c } = setup({ discover: () => { throw new Error('x') } })
    c.register(read, () => 1)
    expect(c.observe().actions).toEqual([])
    expect(await c.invoke({ id: 'count_items', revision: c.observe().revision, input: {} })).toEqual({ ok: false, code: 'denied' })
  })

  it('a write whose second authorization fails, or that commits twice, is not run to a result', async () => {
    let n = 0
    const { c } = setup({ confirmWrite: () => true, authorize: () => ++n === 1 })
    c.register(write, () => 1)
    expect(await c.invoke({ id: 'set_quantity', revision: c.observe().revision, input: { quantity: 50 } })).toEqual({ ok: false, code: 'stale' })
    const two = setup({ confirmWrite: () => true })
    two.c.register(write, (_i, _s, commit) => { commit(() => {}); commit(() => {}); return 1 })
    expect(await two.c.invoke({ id: 'set_quantity', revision: two.c.observe().revision, input: { quantity: 50 } })).toEqual({ ok: false, code: 'failed' })
    const throwing = setup({ confirmWrite: () => true })
    throwing.c.register(write, (_i, _s, commit) => { commit(() => { throw new Error('x') }); return 1 })
    expect(await throwing.c.invoke({ id: 'set_quantity', revision: throwing.c.observe().revision, input: { quantity: 50 } })).toEqual({ ok: false, code: 'outcome_unknown' })
  })

  it('keeps at most 256 completed keys: the oldest is forgotten', async () => {
    const { c } = setup({ confirmWrite: () => true })
    let runs = 0
    c.register(write, () => ++runs)
    const revision = c.observe().revision
    for (let i = 0; i <= 256; i++) await c.invoke({ id: 'set_quantity', revision, input: { quantity: 50 }, key: `k${i}` })
    expect(runs).toBe(257)
    await c.invoke({ id: 'set_quantity', revision, input: { quantity: 50 }, key: 'k256' })
    expect(runs).toBe(257)
    await c.invoke({ id: 'set_quantity', revision, input: { quantity: 50 }, key: 'k0' })
    expect(runs).toBe(258)
  })
})

describe('array inputs (5.0.1)', () => {
  const base = { id: 'pick', description: 'Pick solutions', effect: 'ui' as const }
  const schema = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ type: 'object', properties, additionalProperties: false, ...extra }) as unknown as InteractionDescriptor['inputSchema']
  const ids = { type: 'array', description: 'Solution ids', items: { type: 'string', enum: ['bpm', 'crm', 'erp'] }, minItems: 1, maxItems: 3 }

  it('registers an array of one scalar type with its bounds, and lists it as JSON Schema', () => {
    const { c } = setup()
    c.register({ ...base, inputSchema: schema({ ids, counts: { type: 'array', items: { type: 'integer' }, maxItems: 64 } }, { required: ['ids'] }) }, () => null)
    const listed = createMcpToolAdapter(c).listTools().tools[0]
    expect(listed?.inputSchema).toEqual({ type: 'object', properties: { ids, counts: { type: 'array', items: { type: 'integer' }, maxItems: 64 } }, required: ['ids'], additionalProperties: false })
  })

  it('refuses an array field that is unbounded, nested, or carries other keywords', () => {
    const { c } = setup()
    const bad: unknown[] = [
      { type: 'array', items: { type: 'string' } }, // no maxItems
      { type: 'array', items: { type: 'string' }, maxItems: 65 },
      { type: 'array', items: { type: 'string' }, maxItems: 0 },
      { type: 'array', items: { type: 'string' }, maxItems: 1.5 },
      { type: 'array', items: { type: 'string' }, maxItems: 2, minItems: 3 },
      { type: 'array', items: { type: 'string' }, maxItems: 2, minItems: -1 },
      { type: 'array', maxItems: 2 }, // no items
      { type: 'array', items: [{ type: 'string' }], maxItems: 2 },
      { type: 'array', items: { type: 'array', items: { type: 'string' }, maxItems: 2 }, maxItems: 2 },
      { type: 'array', items: { type: 'object' }, maxItems: 2 },
      { type: 'array', items: { type: 'string', description: 'x' }, maxItems: 2 },
      { type: 'array', items: { type: 'string', enum: [1] }, maxItems: 2 },
      { type: 'array', items: { type: 'string', enum: [] }, maxItems: 2 },
      { type: 'array', items: { type: 'string' }, maxItems: 2, uniqueItems: true },
      { type: 'array', items: { type: 'string' }, maxItems: 2, enum: [['a']] },
      { type: 'array', items: { type: 'string' }, maxItems: 2, description: 1 },
    ]
    for (const f of bad) expect(() => c.register({ ...base, inputSchema: schema({ a: f }) } as InteractionDescriptor, () => null), JSON.stringify(f)).toThrow()
  })

  it('checks an array input: a list, within its bounds, each item of its type and enum', async () => {
    const handler = vi.fn((input: Record<string, unknown>) => input['ids'] ?? null)
    const { c } = setup()
    c.register({ ...base, inputSchema: schema({ ids }) }, handler as never)
    const revision = c.observe().revision
    const call = (input: unknown) => c.invoke({ id: 'pick', revision, input: input as never })
    expect(await call({ ids: ['bpm', 'crm'] })).toEqual({ ok: true, value: ['bpm', 'crm'] })
    expect(Object.isFrozen(handler.mock.calls[0]?.[0]['ids'])).toBe(true)
    for (const input of [{ ids: [] }, { ids: ['bpm', 'crm', 'erp', 'bpm'] }, { ids: 'bpm' }, { ids: ['hr'] }, { ids: [1] }, { ids: [['bpm']] }, { ids: [{ id: 'bpm' }] }, { ids: [null] }]) {
      expect(await call(input), JSON.stringify(input)).toEqual({ ok: false, code: 'invalid_input' })
    }
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('an array without minItems may be empty; numbers stay finite and integers safe', async () => {
    const { c } = setup()
    c.register({ ...base, inputSchema: schema({ n: { type: 'array', items: { type: 'number' }, maxItems: 4 }, i: { type: 'array', items: { type: 'integer' }, maxItems: 4 }, b: { type: 'array', items: { type: 'boolean' }, maxItems: 1 } }) }, () => 'ok')
    const revision = c.observe().revision
    const call = (input: unknown) => c.invoke({ id: 'pick', revision, input: input as never })
    expect(await call({ n: [], i: [1, 2], b: [true] })).toEqual({ ok: true, value: 'ok' })
    for (const input of [{ n: [Infinity] }, { i: [1.5] }, { i: [2 ** 60] }, { b: [true, false] }, { b: ['true'] }]) {
      expect(await call(input), JSON.stringify(input)).toEqual({ ok: false, code: 'invalid_input' })
    }
  })
})

describe('register accept (5.0.1)', () => {
  it('an input the action refuses beyond its schema is invalid_input, and the handler does not run', async () => {
    const handler = vi.fn(() => 'ran')
    const { c } = setup()
    c.register({ id: 'go', description: 'Go', effect: 'ui', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, additionalProperties: false } }, handler,
      { accept: (input) => input['q'] !== 'bad' })
    const revision = c.observe().revision
    expect(await c.invoke({ id: 'go', revision, input: { q: 'bad' } })).toEqual({ ok: false, code: 'invalid_input' })
    expect(handler).not.toHaveBeenCalled()
    expect(await c.invoke({ id: 'go', revision, input: { q: 'good' } })).toEqual({ ok: true, value: 'ran' })
  })

  it('an accept that throws refuses the input', async () => {
    const { c } = setup()
    c.register({ id: 'go', description: 'Go', effect: 'ui', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }, () => 1,
      { accept: () => { throw new Error('x') } })
    expect(await c.invoke({ id: 'go', revision: c.observe().revision, input: {} })).toEqual({ ok: false, code: 'invalid_input' })
  })
})
