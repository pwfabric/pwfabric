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
