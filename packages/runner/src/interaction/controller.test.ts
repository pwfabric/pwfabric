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
