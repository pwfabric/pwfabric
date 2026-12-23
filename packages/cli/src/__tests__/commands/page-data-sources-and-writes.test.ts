/** SOURCE_CYCLE and ON_SUCCESS_NOT_RUN (5.2): what a page declares and the runtime never does. */
import { describe, expect, it } from 'vitest'
import { checkPageData } from '../../commands/lib/page-data.js'

const path = 'app/surfaces/home.receipt.json'
const page = (drawn: unknown) => [{ path, drawn }]
const reading = (id: string, value: string, more: Record<string, unknown> = {}) => ({ id, kind: 'entity', entityType: 'X', query: { filter: { field: 'id', operator: 'in', value } }, ...more })
const sources = (...dataSources: unknown[]) => page({ blocks: [], capabilities: [{ capability: 'platform/persistence', config: { dataSources } }] })

describe('SOURCE_CYCLE', () => {
  it('names a circle once, however long, and a source that reads itself', () => {
    const issues = checkPageData(
      sources(reading('a', "{{pluck(b, 'id')}}"), reading('b', "{{pluck(c, 'id')}}"), { id: 'c', kind: 'entity', entityType: 'X', aggregate: { fn: 'count', filter: { field: 'x', operator: 'eq', value: '{{first(a).id}}' } } }, reading('me2', "{{pluck(me2, 'id')}}"))
    )
    expect(issues.map((i) => [i.code, i.severity])).toEqual([['SOURCE_CYCLE', 'error'], ['SOURCE_CYCLE', 'error']])
    expect(issues[0]!.message).toContain('a → b → c → a')
    expect(issues[1]!.message).toContain('me2 → me2')
  })
  it('a chain, a source outside the circle that reads it, a string, a helper and a state key are no circle of their own', () => {
    expect(checkPageData(sources(reading('a', "{{pluck(b, 'id')}}"), reading('b', "{{state.a || 'a' || a('x')}}")))).toEqual([])
    expect(checkPageData(sources(reading('x', "{{pluck(a, 'id')}}"), reading('a', "{{pluck(b, 'id')}}"), reading('b', "{{pluck(a, 'id')}}")))).toHaveLength(1)
  })
})

describe('ON_SUCCESS_NOT_RUN', () => {
  const write = (onSuccess: unknown[]) => ({ type: 'write', sourceId: 'orders', op: 'create', values: { n: 1 }, onSuccess })
  it('finds it in a form binding, a block\'s action, a capability action and a behavior', () => {
    const issues = checkPageData(
      page({
        blocks: [
          { id: 'buy', type: 'button', props: { action: [write([{ type: 'setState', key: 'k', value: 1 }, write([])])] } },
          { id: 'pay', type: 'button', props: { action: { type: 'capability', capability: 'pay', action: 'start', onSuccess: [{ type: 'capability', capability: 'pay', action: 'end' }] } } },
        ],
        capabilities: [
          { capability: 'platform/entities', config: { formBindings: [{ formId: 'order', sourceId: 'orders', onSuccess: [write([]), { type: 'auth:signOut' }] }] } },
          { capability: 'platform/persistence', config: { behaviors: [{ id: 'x', trigger: { event: 'block:click' }, actions: [write([write([])])] }] } },
        ],
      })
    )
    expect(issues.map((i) => i.code)).toEqual(Array(5).fill('ON_SUCCESS_NOT_RUN'))
    const all = issues.map((i) => i.message).join('\n')
    for (const part of ['form binding of "order" names a "write"', 'form binding of "order" names a "auth:signOut"', 'block "buy"', '"pay.start" (block "pay") names a "capability"', 'a behavior']) expect(all).toContain(part)
  })
  it('finds it in an onError too (5.3): a write there is not run either', () => {
    const issues = checkPageData(
      page({
        blocks: [{ id: 'save', type: 'button', props: { action: { type: 'write', sourceId: 'orders', op: 'create', values: { n: 1 }, onError: [{ type: 'setState', key: 'failed', value: true }, write([])] } } }],
        capabilities: [{ capability: 'platform/entities', config: { formBindings: [{ formId: 'order', sourceId: 'orders', onError: [{ type: 'auth:signOut' }] }] } }],
      })
    )
    expect(issues.map((i) => i.code)).toEqual(['ON_SUCCESS_NOT_RUN', 'ON_SUCCESS_NOT_RUN'])
    expect(issues.map((i) => i.message).join('\n')).toContain('the onError of the form binding of "order" names a "auth:signOut"')
  })
  it('says nothing of the actions that run', () => {
    expect(checkPageData(page({ blocks: [{ id: 'b', type: 'button', props: { action: write([{ type: 'navigate', url: '/thanks' }, { type: 'refreshAll' }]) } }] }))).toEqual([])
  })
})

describe('WRITE_VALUES_MISSING (5.3)', () => {
  const drawn = (blocks: unknown[]) => ({ path: 'app/surfaces/p.receipt.json', drawn: { blocks } })
  it('a create or update with no values outside a form is an error; a form onSubmitAction or a delete is not', async () => {
    const { checkWriteValues } = await import('../../commands/lib/page-data.js')
    const button = (action: unknown) => ({ id: 'b', type: 'button', props: { action } })
    expect(checkWriteValues(drawn([button({ type: 'write', sourceId: 's', op: 'create' })])).map((i) => [i.code, i.severity])).toEqual([['WRITE_VALUES_MISSING', 'error']])
    expect(checkWriteValues(drawn([button({ type: 'write', sourceId: 's', op: 'update', id: '1' })])).length).toBe(1)
    expect(checkWriteValues(drawn([button({ type: 'write', sourceId: 's', op: 'delete', id: '1' })]))).toEqual([])
    expect(checkWriteValues(drawn([button({ type: 'write', sourceId: 's', op: 'create', values: { a: 1 } })]))).toEqual([])
    expect(checkWriteValues(drawn([{ id: 'f', type: 'form', props: { onSubmitAction: { type: 'write', sourceId: 's', op: 'create' } } }]))).toEqual([])
  })
})

describe('WRITE_VALUES_MISSING only where the engine performs the write (5.3)', () => {
  it("an action given as a prop to the app's own block is that block's to send", async () => {
    const { checkWriteValues } = await import('../../commands/lib/page-data.js')
    const send = { type: 'write', sourceId: 's', op: 'create' }
    const drawn = { path: 'p', drawn: { blocks: [{ id: 'own', type: 'story-editor', props: { send }, children: [{ id: 'b', type: 'button', props: { action: send } }] }] } }
    const performs = (t: string) => t !== 'story-editor'
    // the own block's prop: no finding; a kit button inside it: still one
    expect(checkWriteValues(drawn, performs).length).toBe(1)
    expect(checkWriteValues({ path: 'p', drawn: { blocks: [{ id: 'own', type: 'story-editor', props: { send } }] } }, performs)).toEqual([])
  })
})

describe('WHEN_TRUE_ACTION_REFUSED (5.3)', () => {
  it('a when:true behaviour may not write, call a capability or sign in or out; it may change the page', async () => {
    const { checkWhenTrue } = await import('../../commands/lib/page-data.js')
    const behaviour = (actions: unknown[]) => ({ path: 'p', drawn: { blocks: [], capabilities: [{ capability: 'platform/persistence', config: { behaviors: [{ id: 'w', event: 'when:true', when: '{{state.go}}', actions }] } }] } })
    const codes = (actions: unknown[]) => checkWhenTrue(behaviour(actions)).map((i) => [i.code, i.severity])
    expect(codes([{ type: 'write', sourceId: 's', op: 'create', values: { a: 1 } }])).toEqual([['WHEN_TRUE_ACTION_REFUSED', 'error']])
    expect(codes([{ type: 'capability', capability: 'pay', action: 'x' }, { type: 'auth:signIn' }]).length).toBe(2)
    expect(codes([{ type: 'setState', key: 'k', value: 1 }, { type: 'print' }, { type: 'navigate', url: '/thanks' }])).toEqual([])
  })
})
