// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { InteractionDescriptor } from '@pwfabric/contracts'
import { createInteractionController } from './controller.js'
import { bindSurface, type BlockPublication } from './surface.js'

const descriptor: InteractionDescriptor = {
  id: 'choose',
  description: 'Choose a value',
  effect: 'ui',
  inputSchema: { type: 'object', properties: { id: { type: 'integer', enum: [1, 2] } }, required: ['id'], additionalProperties: false },
}
function fixture() {
  const controller = createInteractionController('example', { discover: () => true, authorize: () => true }, () => ({ page: 'home', available: true }))
  const root = document.createElement('main')
  root.dataset['pwApp'] = 'example'
  const block = document.createElement('section')
  root.append(block)
  const surface = bindSurface(root, controller, id => id === 'trusted')
  const publish = (id: string) => {
    block.dataset['blockId'] = id
    const detail: BlockPublication = { content: { selected: 1 }, actions: [{ descriptor, handler: input => input }] }
    block.dispatchEvent(new CustomEvent('pw:publish', { bubbles: true, detail }))
    return detail
  }
  return { controller, surface, publish }
}
describe('surface publication', () => {
  it('requires opt-in, expires a page and coalesces revision notifications', async () => {
    const { controller, surface, publish } = fixture()
    const listener = vi.fn()
    const stop = controller.subscribe(listener)
    publish('unknown')
    expect(controller.observe().content).toEqual({})
    const old = publish('trusted')
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(1)
    const { revision, protocol, content } = controller.observe()
    expect(protocol).toBe('1.0')
    expect(content).toEqual({ trusted: { selected: 1 } })
    const request = { id: 'choose', input: { id: 2 }, revision }
    expect(await controller.invoke(request)).toEqual({ ok: true, value: { id: 2 } })
    expect(await controller.invoke({ ...request, input: { id: 3 } })).toEqual({ ok: false, code: 'invalid_input' })
    stop()
    surface.clear()
    expect(await controller.invoke(request)).toEqual({ ok: false, code: 'stale' })
    publish('trusted')
    old.release?.()
    expect(controller.observe().actions).toHaveLength(1)
    surface.close()
    publish('trusted')
    expect(controller.observe().actions).toHaveLength(0)
    controller.dispose()
    expect(await controller.invoke(request)).toEqual({ ok: false, code: 'unavailable' })
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
it('publishes a validated result once and discards pending publication on invalidation', async () => {
  const { controller } = fixture()
  const publish = vi.fn(() => controller.invalidate())
  let stale = false
  controller.register(descriptor, async (_, __, commit) => {
    commit?.(publish)
    if (stale) controller.invalidate()
    return { id: 8 }
  })
  const run = () => controller.invoke({revision:controller.observe().revision,id:'choose',input:{id:1}})
  expect(await run()).toEqual({ok:true,value:{id:8}})
  stale = true
  expect(await run()).toEqual({ok:false,code:'outcome_unknown'})
  expect(publish).toHaveBeenCalledTimes(1)
})

describe('a published write that reports its outcome (5.0.1)', () => {
  const save: InteractionDescriptor = {
    id: 'save_request',
    description: 'Send the demo request',
    effect: 'write',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, maxItems: 3 } }, required: ['ids'], additionalProperties: false },
  }
  function writeFixture(perform: (action: unknown) => Promise<unknown>) {
    const controller = createInteractionController('example', { discover: () => true, authorize: () => true, confirmWrite: () => true }, () => ({ page: 'home', available: true }))
    const root = document.createElement('main')
    root.dataset['pwApp'] = 'example'
    const block = document.createElement('section')
    block.dataset['blockId'] = 'assistant'
    root.append(block)
    bindSurface(root, controller, (id) => id === 'assistant')
    // What a mount block publishes: a handler that runs the write through ctx.perform and returns how it ended.
    const detail: BlockPublication = {
      content: {},
      actions: [{ descriptor: save, handler: async (input) => {
        const out = await perform({ type: 'write', sourceId: 'requests', op: 'create', values: { solutions: input['ids'] } }) as { ok: boolean; record?: { id: string }; reason?: string }
        return out.ok ? { written: true, id: out.record?.id ?? null } : { written: false, reason: out.reason ?? 'error' }
      } }],
    }
    block.dispatchEvent(new CustomEvent('pw:publish', { bubbles: true, detail }))
    return { controller, invoke: () => controller.invoke({ id: 'save_request', revision: controller.observe().revision, input: { ids: ['bpm', 'crm'] } }) }
  }

  it('the call settles when the write did, with the record id', async () => {
    let finish!: (v: unknown) => void
    const performed: unknown[] = []
    const { invoke } = writeFixture((action) => { performed.push(action); return new Promise((r) => { finish = r }) })
    const call = invoke()
    let settled = false
    void call.then(() => { settled = true })
    await new Promise((r) => setTimeout(r, 0))
    expect(settled).toBe(false)
    finish({ ok: true, record: { id: 'r7', solutions: ['bpm', 'crm'] } })
    expect(await call).toEqual({ ok: true, value: { written: true, id: 'r7' } })
    expect(performed).toEqual([{ type: 'write', sourceId: 'requests', op: 'create', values: { solutions: ['bpm', 'crm'] } }])
  })

  it('a refused write comes back as its reason, and a write the page moved under is outcome_unknown', async () => {
    expect(await writeFixture(async () => ({ ok: false, reason: 'forbidden' })).invoke()).toEqual({ ok: true, value: { written: false, reason: 'forbidden' } })
    const moved = writeFixture(async () => { moved.controller.invalidate(); return { ok: true, record: { id: 'r8' } } })
    expect(await moved.invoke()).toEqual({ ok: false, code: 'outcome_unknown' })
  })
})
