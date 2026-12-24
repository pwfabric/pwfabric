import { afterEach, describe, expect, it, vi } from 'vitest'
import { authorizedBlocks, defaultBlockDecision, dynamicBlocks, staticBlocks } from './block-registry.js'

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
    expect(loader.register).toHaveBeenCalledWith('a', { Component, definition: { name: 'a' } }, expect.objectContaining({ blockType: 'a' }))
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
  it('a module that loaded before the renderer defined the runtime is registered by prepare', async () => {
    const Component = () => null
    const g = globalThis as { __pwfabric_runtime?: unknown }
    const runtime = g.__pwfabric_runtime
    delete g.__pwfabric_runtime
    try {
      const reg = staticBlocks([desc('a')], { a: async () => ({ Component }) })
      reg.warm([{ type: 'a' }])
      await new Promise((r) => setTimeout(r, 0))
      expect(loader.register).not.toHaveBeenCalled()
      g.__pwfabric_runtime = runtime
      await reg.prepare([{ type: 'a' }], {} as never)
      expect(loader.register).toHaveBeenCalledTimes(1)
      expect(loader.register).toHaveBeenCalledWith('a', { Component, definition: null }, expect.objectContaining({ blockType: 'a' }))
      await reg.prepare([{ type: 'a' }], {} as never)
      expect(loader.register).toHaveBeenCalledTimes(1)
    } finally {
      g.__pwfabric_runtime = runtime
    }
  })
  it('a module whose evaluation fails before the runtime exists is never evaluated that early (the module map keeps a failure)', async () => {
    const Component = () => null
    const g = globalThis as { __pwfabric_runtime?: unknown }
    const runtime = g.__pwfabric_runtime
    delete g.__pwfabric_runtime
    // A browser module map: the first evaluation decides, for ever.
    let settled: Promise<{ Component: () => null }> | undefined
    const load = vi.fn(() => (settled ??= g.__pwfabric_runtime ? Promise.resolve({ Component }) : Promise.reject(new Error('jsx runtime is not seeded yet'))))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const reg = staticBlocks([desc('a')], { a: load })
      reg.warm([{ type: 'a' }])
      await new Promise((r) => setTimeout(r, 0))
      g.__pwfabric_runtime = runtime
      await reg.prepare([{ type: 'a' }], {} as never)
      expect(loader.register).toHaveBeenCalledWith('a', { Component, definition: null }, expect.objectContaining({ blockType: 'a' }))
    } finally {
      g.__pwfabric_runtime = runtime
      warn.mockRestore()
    }
  })
  it('describes its blocks without a fetchable module', async () => {
    const reg = staticBlocks([desc('a')], { a: async () => ({ Component: () => null }) })
    const out = await reg.descriptors()
    expect(out[0]?.moduleUrl).toMatch(/^static:a#\d+$/)
    expect(out[0]?.integrity).toBe('')
    expect(reg.kind).toBe('static')
    expect(reg.types()).toEqual(['a'])
  })
  it('two apps that carry a block of the same type register each its own; the same loaders keep their name', async () => {
    const A = () => null
    const B = () => null
    const ofA = { a: async () => ({ Component: A }) }
    const a = staticBlocks([desc('a')], ofA)
    const b = staticBlocks([desc('a')], { a: async () => ({ Component: B }) })
    await a.prepare([{ type: 'a' }], {} as never)
    await b.prepare([{ type: 'a' }], {} as never)
    const [da, db] = [(await a.descriptors())[0], (await b.descriptors())[0]]
    expect(da?.moduleUrl).not.toBe(db?.moduleUrl)
    expect(loader.register).toHaveBeenNthCalledWith(1, 'a', { Component: A, definition: null }, da)
    expect(loader.register).toHaveBeenNthCalledWith(2, 'a', { Component: B, definition: null }, db)
    // A host that opens the same app again does not add a module each time.
    expect((await staticBlocks([desc('a')], ofA).descriptors())[0]?.moduleUrl).toBe(da?.moduleUrl)
  })
  it('a type with no loader is skipped, not thrown', async () => {
    const reg = staticBlocks([desc('a')], {})
    await expect(reg.prepare([{ type: 'a' }], {} as never)).resolves.toBeUndefined()
  })
})

describe('authorizedBlocks', () => {
  it('loads only explicitly trusted descriptors and strips denied block nodes', async () => {
    const prepare = vi.fn()
    const base = {
      kind: 'dynamic' as const,
      descriptors: async () => [desc('trusted'), desc('unknown'), desc('isolated')],
      types: () => ['trusted', 'unknown', 'isolated'],
      warm: vi.fn(), prepare,
    }
    const registry = authorizedBlocks(base, descriptor => descriptor.blockType === 'trusted' ? 'trusted' : descriptor.blockType === 'isolated' ? 'isolated' : 'blocked')
    expect((await registry.descriptors()).map(x => x.blockType)).toEqual(['trusted'])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Only trusted modules are fetched ahead.
    registry.warm([{ type: 'unknown' }, { type: 'trusted' }])
    expect(base.warm).toHaveBeenCalledWith([{ type: 'trusted' }])
    await registry.prepare([{ type: 'trusted' }, { type: 'unknown' }, { type: 'isolated' }], {} as never)
    expect(prepare).toHaveBeenCalledWith([{ type: 'trusted' }], expect.anything())
    expect(registry.types()).toEqual(['trusted'])
    // A dropped type is said once, never silently.
    expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('"unknown"'))).toHaveLength(1)
    expect(warn.mock.calls.some((c) => String(c[0]).includes('"isolated"'))).toBe(true)
    warn.mockRestore()
  })

  it('warms nothing executable before the decisions are in', () => {
    const base = { kind: 'dynamic' as const, descriptors: async () => [desc('a')], types: () => ['a'], warm: vi.fn(), prepare: vi.fn() }
    authorizedBlocks(base, () => 'trusted').warm([{ type: 'a' }])
    expect(base.warm).not.toHaveBeenCalled()
  })

  it('asks the host once per registry, not once per page', async () => {
    const authorize = vi.fn(() => 'trusted' as const)
    const base = { kind: 'dynamic' as const, descriptors: async () => [desc('a'), desc('b')], types: () => ['a', 'b'], warm: vi.fn(), prepare: vi.fn() }
    const registry = authorizedBlocks(base, authorize)
    await registry.prepare([{ type: 'a' }], {} as never)
    await registry.prepare([{ type: 'b' }], {} as never)
    expect(authorize).toHaveBeenCalledTimes(2)
  })
})

describe('authorizedBlocks, edge cases', () => {
  it('refuses a duplicate descriptor, and asks again after that failure', async () => {
    let dup = true
    const base = { kind: 'dynamic' as const, descriptors: async () => (dup ? [desc('a'), desc('a')] : [desc('a')]), types: () => ['a'], warm: vi.fn(), prepare: vi.fn() }
    const registry = authorizedBlocks(base, () => 'trusted')
    await expect(registry.descriptors()).rejects.toThrow(/duplicate/)
    dup = false
    expect((await registry.descriptors()).map((d) => d.blockType)).toEqual(['a'])
  })

  it('drops non-object nodes, keeps unregistered types, and filters children', async () => {
    const prepare = vi.fn()
    const base = { kind: 'dynamic' as const, descriptors: async () => [desc('ok'), desc('no')], types: () => ['ok', 'no'], warm: vi.fn(), prepare }
    const registry = authorizedBlocks(base, (d) => (d.blockType === 'ok' ? 'trusted' : 'blocked'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await registry.prepare([null, 'text', { type: 'ok', children: [{ type: 'no' }, { type: 'grid' }] }, { type: 'grid' }, { children: 'x' }], {} as never)
    expect(prepare).toHaveBeenCalledWith([{ type: 'ok', children: [{ type: 'grid' }] }, { type: 'grid' }, { children: 'x' }], expect.anything())
    await registry.prepare('not a list', {} as never)
    expect(prepare).toHaveBeenLastCalledWith('not a list', expect.anything())
    warn.mockRestore()
  })

  it('a static registry with no block types warms before the decisions; types are empty until then', () => {
    const base = { kind: 'static' as const, descriptors: async () => [], types: () => [] as string[], warm: vi.fn(), prepare: vi.fn() }
    const registry = authorizedBlocks(base, () => 'trusted')
    expect(registry.types()).toEqual([])
    registry.warm([{ type: 'x' }])
    expect(base.warm).toHaveBeenCalledWith([{ type: 'x' }])
  })
})

describe('defaultBlockDecision', () => {
  it('trusts a module the renderer verifies, and blocks one without an integrity', () => {
    expect(defaultBlockDecision(desc('a'))).toBe('trusted')
    expect(defaultBlockDecision({ ...desc('a'), integrity: '' })).toBe('blocked')
    expect(defaultBlockDecision({ ...desc('a'), integrity: '  ' })).toBe('blocked')
  })
  it("follows the build's execution decision", () => {
    expect(defaultBlockDecision({ ...desc('a'), execution: { mode: 'trusted', profile: 'native' } })).toBe('trusted')
    // The build's generated display of an untrusted pack's view/1 data.
    expect(defaultBlockDecision({ ...desc('a'), execution: { mode: 'isolated', profile: 'view/1' } })).toBe('trusted')
    // An isolated profile the page has no adapter for.
    expect(defaultBlockDecision({ ...desc('a'), execution: { mode: 'isolated', profile: 'compute-js/1' } })).toBe('blocked')
    expect(defaultBlockDecision({ ...desc('a'), execution: { mode: 'isolated', profile: 'native' } })).toBe('blocked')
    expect(defaultBlockDecision({ ...desc('a'), integrity: '', execution: { mode: 'trusted', profile: 'native' } })).toBe('blocked')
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

describe('block registry: the corners a host meets', () => {
  it('a module that exports its component as default registers, and a definition that is not an object registers as none', async () => {
    const Component = () => null
    const reg = staticBlocks([desc('a')], { a: async () => ({ default: Component, definition: 'nope' }) })
    await reg.prepare([{ type: 'a' }], {} as never)
    expect(loader.register).toHaveBeenCalledWith('a', { Component, definition: null }, expect.objectContaining({ blockType: 'a' }))
  })
  it('a module that exports no component is reported once and registers nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const reg = staticBlocks([desc('a')], { a: async () => ({}) })
    await reg.prepare([{ type: 'a' }], {} as never)
    expect(loader.register).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('exports no component'))
    warn.mockRestore()
  })
  it('a block that keeps failing is reported by prepare, but the page still settles', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const load = vi.fn(async () => {
      throw new Error('offline')
    })
    const reg = staticBlocks([desc('a')], { a: load })
    await expect(reg.prepare([{ type: 'a' }], {} as never)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
  it('a head start that fails says nothing, and warming a tree with odd nodes skips them', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const reg = staticBlocks([desc('a')], {
      a: async () => {
        throw new Error('early')
      },
    })
    reg.warm([null, 'x', { type: '' }, { type: 'a', children: [{ type: 'a' }, 4] }])
    reg.warm('not a list')
    await Promise.resolve()
    await Promise.resolve()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
  it('a static registry runs without the runtime seeded: nothing to register into', async () => {
    const saved = (globalThis as { __pwfabric_runtime?: unknown }).__pwfabric_runtime
    delete (globalThis as { __pwfabric_runtime?: unknown }).__pwfabric_runtime
    const load = vi.fn(async () => ({ Component: () => null }))
    await staticBlocks([desc('a')], { a: load }).prepare([{ type: 'a' }], {} as never)
    expect(load).toHaveBeenCalledTimes(1)
    ;(globalThis as { __pwfabric_runtime?: unknown }).__pwfabric_runtime = saved
  })
  it('a dynamic registry names its types once its manifest is read', async () => {
    const reg = dynamicBlocks('./blocks/', 'http://h.example/', (async () => [desc('a'), desc('b')]) as never)
    expect(reg.types()).toEqual([])
    await reg.descriptors()
    await reg.descriptors()
    expect(reg.types()).toEqual(['a', 'b'])
  })
})
