import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assemblePwapp } from '../../dev/assemble.js'
import { openPaintSandbox, paintSandboxLimits, type PaintSandbox } from '../../dev/paint-sandbox.js'
import { PaintSession, paintPages, sandboxRequired, type StaticPaintInput } from '../../dev/static-paint.js'
import { makeApp } from './helpers.js'
import { openVmReference } from './vm-reference.js'

vi.setConfig({ testTimeout: 120_000 })

// The inputs the build handed the first paint, kept so the same pages can be painted through another sandbox.
const captured: StaticPaintInput[] = []
vi.mock('../../dev/static-paint.js', async (original) => {
  const actual = await original<typeof import('../../dev/static-paint.js')>()
  return {
    ...actual,
    paintPages: (input: StaticPaintInput, session?: InstanceType<typeof actual.PaintSession>) => {
      captured.push(input)
      return actual.paintPages(input, session)
    },
  }
})

const require = createRequire(import.meta.url)
const open = (limits: Parameters<typeof paintSandboxLimits>[0] = {}): PaintSandbox => {
  const o = openPaintSandbox({ limits })
  if ('unavailable' in o) throw new Error(`isolated-vm is not available here: ${o.unavailable}`)
  return o.sandbox
}

let sandboxes: PaintSandbox[] = []
let cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const s of sandboxes) s.dispose()
  sandboxes = []
  await Promise.all(cleanups.map((c) => c()))
  cleanups = []
  captured.length = 0
})
const track = (s: PaintSandbox): PaintSandbox => {
  sandboxes.push(s)
  return s
}

describe('the first paint sandbox: what block code can reach', () => {
  it('exposes no host globals', () => {
    const s = track(open())
    for (const name of ['process', 'require', 'module', 'Buffer', 'fetch', 'XMLHttpRequest', 'WebSocket', 'setImmediate', '__linkHref', 'global']) {
      expect(s.evaluate(`typeof ${name}`), name).toBe('undefined')
    }
    // Environment and file system have nothing to be read from.
    expect(s.evaluate(`typeof process === 'undefined' && typeof require === 'undefined'`)).toBe(true)
  })

  it('a constructor chain leads only to the sandbox’s own objects', () => {
    const s = track(open())
    expect(s.evaluate(`(function () {}).constructor('return typeof process')()`)).toBe('undefined')
    expect(s.evaluate(`globalThis.constructor.constructor('return typeof require')()`)).toBe('undefined')
    expect(s.evaluate(`Function('return this')() === globalThis`)).toBe(true)
    expect(s.evaluate(`(() => {}).constructor('return typeof fetch')()`)).toBe('undefined')
    expect(s.evaluate(`Object.getPrototypeOf(async function () {}).constructor('return typeof process')().constructor === Promise`)).toBe(true)
  })

  it('stops a call that runs too long, and goes on afterwards', () => {
    const s = track(open({ loadTimeoutMs: 300 }))
    const started = Date.now()
    expect(() => s.evaluate('while (true) {}')).toThrow(/timed out/i)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(s.disposed).toBe(false)
    expect(s.evaluate('1 + 1')).toBe(2)
  })

  it('ends the isolate when it passes its memory limit, and the host goes on', () => {
    const s = track(open({ memoryLimitMb: 16 }))
    expect(() => s.evaluate('var keep = []; for (;;) keep.push(new Array(100000).fill(1))')).toThrow()
    expect(s.disposed).toBe(true)
  })

  it('dispose is safe twice', () => {
    const s = open()
    s.dispose()
    s.dispose()
    expect(s.disposed).toBe(true)
  })
})

describe('the first paint sandbox: the same HTML as the reference', () => {
  it('paints an app’s pages to exactly the HTML the in-process reference gives', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    const built = await assemblePwapp(a.root, { cacheDir: null })
    expect(built.ok).toBe(true)
    const input = captured[0] as StaticPaintInput
    expect(input.pages.length).toBeGreaterThan(0)
    const sandboxed = await paintPages(input)
    const reference = await paintPages(input, new PaintSession({ open: () => openVmReference() }))
    expect(sandboxed.pages.length).toBe(input.pages.length)
    expect(sandboxed.pages.map((p) => p.html).join('').length).toBeGreaterThan(200)
    expect(sandboxed.pages).toEqual(reference.pages)
    expect(sandboxed.diagnostics).toEqual(reference.diagnostics)
  })

  it('one sandbox paints every call of a build (the renderer is loaded once)', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    await assemblePwapp(a.root, { cacheDir: null })
    const input = captured[0] as StaticPaintInput
    const session = new PaintSession()
    const first = await paintPages(input, session)
    const second = await paintPages(input, session)
    session.dispose()
    expect(second.pages).toEqual(first.pages)
  })
})

describe('the first paint without isolated-vm', () => {
  const unavailable = (): never => {
    throw new Error('No native build was found for platform=test arch=none runtime=node')
  }
  const input = async (): Promise<StaticPaintInput> => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    await assemblePwapp(a.root, { cacheDir: null })
    return captured[0] as StaticPaintInput
  }

  it('is skipped with one warning and no pages: the browser draws them', async () => {
    const painted = await paintPages(await input(), new PaintSession({ load: unavailable, required: false }))
    expect(painted.pages).toEqual([])
    expect(painted.diagnostics).toHaveLength(1)
    expect(painted.diagnostics[0]).toMatchObject({ severity: 'warning', code: 'STATIC_PAINT_SANDBOX_UNAVAILABLE' })
    expect(painted.diagnostics[0]?.message).toContain('first paint skipped: isolated-vm is not available on this platform; pages render in the browser')
  })

  it('says it once per build, however many locales are painted', async () => {
    const i = await input()
    const session = new PaintSession({ load: unavailable, required: false })
    const one = await paintPages(i, session)
    const two = await paintPages(i, session)
    expect(one.diagnostics).toHaveLength(1)
    expect(two.diagnostics).toEqual([])
  })

  it('is an error when the sandbox is required (PWF_REQUIRE_SANDBOX=1)', async () => {
    const painted = await paintPages(await input(), new PaintSession({ load: unavailable, required: true }))
    expect(painted.pages).toEqual([])
    expect(painted.diagnostics).toHaveLength(1)
    expect(painted.diagnostics[0]).toMatchObject({ severity: 'error', code: 'STATIC_PAINT_SANDBOX_REQUIRED' })
  })

  it('a module without an isolate class counts as unavailable', () => {
    expect(openPaintSandbox({ load: () => ({}) })).toEqual({ unavailable: 'the module has no Isolate' })
    expect(openPaintSandbox({ load: () => undefined })).toEqual({ unavailable: 'the module has no Isolate' })
  })

  it('reads the requirement and the limits from the environment', () => {
    expect(sandboxRequired({ PWF_REQUIRE_SANDBOX: '1' })).toBe(true)
    expect(sandboxRequired({ PWF_REQUIRE_SANDBOX: 'true' })).toBe(true)
    expect(sandboxRequired({ PWF_REQUIRE_SANDBOX: '0' })).toBe(false)
    expect(sandboxRequired({})).toBe(false)
    expect(paintSandboxLimits({}, { PWF_SANDBOX_MEMORY_MB: '64', PWF_SANDBOX_TIMEOUT_MS: '2500' })).toMatchObject({ memoryLimitMb: 64, renderTimeoutMs: 2500 })
    expect(paintSandboxLimits({}, { PWF_SANDBOX_MEMORY_MB: 'x' })).toMatchObject({ memoryLimitMb: 128, renderTimeoutMs: 5000 })
    expect(paintSandboxLimits({ memoryLimitMb: 32 }, { PWF_SANDBOX_MEMORY_MB: '64' }).memoryLimitMb).toBe(32)
  })

  it('the renderer file is the one the runner ships', async () => {
    expect((await readFile(require.resolve('@pwfabric/runner/static.js'), 'utf8')).length).toBeGreaterThan(100_000)
  })
})
