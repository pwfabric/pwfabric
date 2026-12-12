import { afterEach, describe, expect, it, vi } from 'vitest'
import { dynamicBlocks, staticBlocks } from './block-registry.js'

const desc = (blockType: string) => ({
  blockType,
  moduleUrl: `blocks/${blockType}.mjs`,
  integrity: 'abc',
  publisher: 'p',
  publisherVerified: false,
  definition: { name: blockType, props: [] },
})

const loader = { register: vi.fn(), isLoaded: vi.fn(() => false) }
;(globalThis as { __pwfabric_runtime?: unknown }).__pwfabric_runtime = { BlockModuleLoader: loader }
afterEach(() => vi.clearAllMocks())

describe('staticBlocks', () => {
  it('registers a used block type once, with its component and definition', async () => {
    const Component = () => null
    const load = vi.fn(async () => ({ Component, definition: { name: 'a' } }))
    const reg = staticBlocks([desc('a'), desc('b')], { a: load, b: async () => ({ Component }) })
    const tree = [{ type: 'a', children: [{ type: 'a' }] }]
    await reg.prepare(tree, {} as never)
    await reg.prepare(tree, {} as never)
    expect(load).toHaveBeenCalledTimes(1)
    expect(loader.register).toHaveBeenCalledTimes(1)
    expect(loader.register).toHaveBeenCalledWith('a', { Component, definition: { name: 'a' } })
  })
  it('a head start that ran before the renderer was ready is tried again by prepare, and the block registers', async () => {
    const Component = () => null
    let ready = false
    const load = vi.fn(async () => {
      if (!ready) throw new Error('jsx runtime is not seeded yet')
      return { Component }
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const reg = staticBlocks([desc('a')], { a: load })
    reg.warm([{ type: 'a' }])
    await Promise.resolve()
    ready = true
    await reg.prepare([{ type: 'a' }], {} as never)
    expect(load).toHaveBeenCalledTimes(2)
    expect(loader.register).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
  it('describes its blocks without a fetchable module', async () => {
    const reg = staticBlocks([desc('a')], { a: async () => ({ Component: () => null }) })
    const out = await reg.descriptors()
    expect(out[0]?.moduleUrl).toBe('static:a')
    expect(out[0]?.integrity).toBe('')
    expect(reg.kind).toBe('static')
    expect(reg.types()).toEqual(['a'])
  })
  it('a type with no loader is skipped, not thrown', async () => {
    const reg = staticBlocks([desc('a')], {})
    await expect(reg.prepare([{ type: 'a' }], {} as never)).resolves.toBeUndefined()
  })
})

describe('dynamicBlocks', () => {
  it('reads the manifest and makes module urls absolute against the app folder', async () => {
    const fetchJson = vi.fn(async () => [desc('a')])
    const reg = dynamicBlocks('./blocks', 'http://h.example/app/index.html', fetchJson as never)
    const out = await reg.descriptors()
    expect(out[0]?.moduleUrl).toBe('http://h.example/app/blocks/a.mjs')
    expect(reg.kind).toBe('dynamic')
  })
  it('prepare hands the tree to the renderer', async () => {
    const reg = dynamicBlocks('./blocks', 'http://h.example/', (async () => [desc('a')]) as never)
    await reg.descriptors()
    const fabric = { loadBlocks: vi.fn(async () => undefined) }
    await reg.prepare([{ type: 'a' }], fabric as never)
    expect(fabric.loadBlocks).toHaveBeenCalledTimes(1)
  })
})
