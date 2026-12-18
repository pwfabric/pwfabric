/**
 * The sandbox the static first paint runs in.
 *
 * The first paint evaluates `@pwfabric/runner/static.js` and every placed
 * block's module, then renders each page to a string. That code is not the
 * CLI's own, so it runs in an isolated JavaScript sandbox (isolated-vm, a V8
 * isolate with its own heap): the code gets no Node APIs (no `process`, no
 * `require`, no file system, no network), a time limit on every call and a
 * memory limit on the whole isolate.
 *
 * The boundary is plain data: strings go in (the page's surface and render
 * options as JSON), a string comes out (`{ html, failed }`). The two function
 * options a render needs are not passed as functions: `linkHref` is an
 * explicit host callback that takes and returns a string, and the identity
 * and address options are no-op stubs written inside the sandbox.
 *
 * `isolated-vm` is an optional dependency (a native addon with prebuilt
 * binaries). When it cannot be loaded, {@link openPaintSandbox} says so and
 * the caller skips the first paint; nothing else runs the code.
 */
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/** Defaults: the isolate's heap, and the time one call may take. */
export const DEFAULT_MEMORY_LIMIT_MB = 128
export const DEFAULT_LOAD_TIMEOUT_MS = 20_000
export const DEFAULT_RENDER_TIMEOUT_MS = 5_000

export interface PaintSandboxLimits {
  /** The isolate's heap limit in megabytes; the isolate is disposed when it is exceeded. */
  readonly memoryLimitMb: number
  /** The most one load step (the renderer, a block's module) may take, in milliseconds. */
  readonly loadTimeoutMs: number
  /** The most one page render may take, in milliseconds. */
  readonly renderTimeoutMs: number
}

/** The limits in force: the defaults, then the environment (`PWF_SANDBOX_MEMORY_MB`, `PWF_SANDBOX_TIMEOUT_MS`), then `given`. */
export function paintSandboxLimits(given: Partial<PaintSandboxLimits> = {}, env: NodeJS.ProcessEnv = process.env): PaintSandboxLimits {
  const positive = (v: string | undefined): number | undefined => {
    const n = v === undefined ? NaN : Number(v)
    return Number.isFinite(n) && n > 0 ? n : undefined
  }
  const memory = positive(env['PWF_SANDBOX_MEMORY_MB'])
  const timeout = positive(env['PWF_SANDBOX_TIMEOUT_MS'])
  return {
    memoryLimitMb: given.memoryLimitMb ?? memory ?? DEFAULT_MEMORY_LIMIT_MB,
    loadTimeoutMs: given.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS,
    renderTimeoutMs: given.renderTimeoutMs ?? timeout ?? DEFAULT_RENDER_TIMEOUT_MS,
  }
}

/** What one page render came out as. */
export interface PaintRender {
  readonly html: string
  readonly failed: readonly { readonly blockType: string; readonly message: string }[]
}

/** What a page render may vary on, beside the page opened with {@link PaintSandbox.openPage}. */
export interface PaintVariant {
  /** The breakpoint, in place of the page's own. */
  readonly viewport?: string
  /** The surface's capabilities, in place of the page's own (an address probe seeds them). */
  readonly capabilities?: unknown
}

/** One host import a module loaded in the sandbox may name: a global the renderer seeded, or a shared module by its shim. */
export type PaintImport = { readonly specifier: string; readonly global: string } | { readonly specifier: string; readonly module: string }

/** One loaded sandbox: the renderer, the blocks, and the page being drawn. */
export interface PaintSandbox {
  /** True once the isolate is gone: disposed, or over its memory limit. */
  readonly disposed: boolean
  /** Runs a script in the sandbox (the renderer's bundle goes in this way). Returns what the script's last expression is when that is plain data. */
  evaluate(source: string, filename?: string): unknown
  /**
   * Tells the sandbox which host imports a block's `require` may name: by
   * specifier, the global the renderer's bundle seeded, or the shared module
   * ({@link PaintSandbox.loadModule}) that answers it.
   */
  setImports(imports: readonly PaintImport[]): void
  /** Evaluates one shared module's CommonJS body (lit-html, …) under its shim name; it imports nothing. */
  loadModule(shim: string, body: string): void
  /** Evaluates one block's compiled CommonJS body; throws when the module fails to load. */
  loadBlock(blockType: string, body: string): void
  /** Evaluates one capability module's compiled CommonJS body; throws when the module fails to load. */
  loadCapability(namespace: string, body: string): void
  /** Hands the loaded blocks and capabilities to the renderer, with the manifest the render options carry. */
  register(manifest: unknown): void
  /** Opens a page: its surface and render options (JSON strings, copied once), and the host's `linkHref` for it. */
  openPage(surfaceJson: string, optionsJson: string, linkHref: (href: string) => string): void
  /** Renders the open page, as it is or in a variant. */
  render(variant?: PaintVariant): PaintRender
  /** Disposes the isolate. Safe to call twice. */
  dispose(): void
}

/** The result of asking for a sandbox. */
export type PaintSandboxOpening = { readonly sandbox: PaintSandbox } | { readonly unavailable: string }

type Ivm = typeof import('isolated-vm')

/**
 * What the sandbox needs that a bare V8 isolate lacks: a `console` that says
 * nothing, timers that never run, and the few web-platform classes the
 * renderer and the blocks use while rendering. Nothing here reaches the host.
 */
const SHIMS = `(function () {
  var G = globalThis
  G.self = G
  var n = function () {}
  if (typeof G.console === 'undefined') G.console = { log: n, info: n, warn: n, error: n, debug: n, trace: n }
  if (typeof G.queueMicrotask === 'undefined') G.queueMicrotask = function (f) { Promise.resolve().then(f) }
  if (typeof G.setTimeout === 'undefined') {
    var id = 0
    G.setTimeout = function () { return ++id }
    G.clearTimeout = n
    G.setInterval = function () { return ++id }
    G.clearInterval = n
  }
  if (typeof G.structuredClone === 'undefined') G.structuredClone = function (v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)) }
  if (typeof G.TextEncoder === 'undefined') {
    G.TextEncoder = function () { this.encoding = 'utf-8' }
    G.TextEncoder.prototype.encode = function (s) {
      s = String(s === undefined ? '' : s)
      var out = [], i, c
      for (i = 0; i < s.length; i++) {
        c = s.charCodeAt(i)
        if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { c = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00) }
        if (c < 0x80) out.push(c)
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
        else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
        else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
      }
      return new Uint8Array(out)
    }
    G.TextEncoder.prototype.encodeInto = function (s, dst) {
      var b = this.encode(s), k = Math.min(b.length, dst.length)
      dst.set(b.subarray(0, k))
      return { read: s.length, written: k }
    }
  }
  if (typeof G.TextDecoder === 'undefined') {
    G.TextDecoder = function () { this.encoding = 'utf-8' }
    G.TextDecoder.prototype.decode = function (b) {
      if (!b) return ''
      b = b instanceof Uint8Array ? b : new Uint8Array(b.buffer || b)
      var s = '', i = 0, c
      while (i < b.length) {
        c = b[i++]
        if (c < 0x80) s += String.fromCharCode(c)
        else if (c < 0xe0) s += String.fromCharCode(((c & 31) << 6) | (b[i++] & 63))
        else if (c < 0xf0) s += String.fromCharCode(((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63))
        else { c = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63); c -= 0x10000; s += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 1023)) }
      }
      return s
    }
  }
  if (typeof G.URLSearchParams === 'undefined') {
    G.URLSearchParams = function (init) {
      this._p = []
      if (typeof init === 'string') {
        init = init.replace(/^\\?/, '')
        if (init) init.split('&').forEach(function (kv) { var a = kv.split('='); this._p.push([decodeURIComponent(a[0]), decodeURIComponent(a[1] || '')]) }, this)
      } else if (init) Object.keys(init).forEach(function (k) { this._p.push([k, String(init[k])]) }, this)
    }
    var P = G.URLSearchParams.prototype
    P.get = function (k) { for (var i = 0; i < this._p.length; i++) if (this._p[i][0] === k) return this._p[i][1]; return null }
    P.getAll = function (k) { return this._p.filter(function (e) { return e[0] === k }).map(function (e) { return e[1] }) }
    P.has = function (k) { return this.get(k) !== null }
    P.set = function (k, v) { this.delete(k); this._p.push([k, String(v)]) }
    P.append = function (k, v) { this._p.push([k, String(v)]) }
    P.delete = function (k) { this._p = this._p.filter(function (e) { return e[0] !== k }) }
    P.forEach = function (f) { this._p.forEach(function (e) { f(e[1], e[0]) }) }
    P.keys = function () { return this._p.map(function (e) { return e[0] })[Symbol.iterator]() }
    P.values = function () { return this._p.map(function (e) { return e[1] })[Symbol.iterator]() }
    P.entries = function () { return this._p.slice()[Symbol.iterator]() }
    P[Symbol.iterator] = P.entries
    P.toString = function () { return this._p.map(function (e) { return encodeURIComponent(e[0]) + '=' + encodeURIComponent(e[1]) }).join('&') }
  }
  // Random bytes come from the host (node:crypto), through a callback that takes a
  // count and returns hex: the renderer draws a nonce per render (the markers
  // that place a mount container's children), which page content must not guess.
  var randomHex = G.__randomHex
  delete G.__randomHex
  if (typeof G.crypto === 'undefined' && typeof randomHex === 'function') {
    var fill = function (a) {
      var bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
      var hex = String(randomHex(bytes.length))
      for (var i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16)
      return a
    }
    G.crypto = {
      getRandomValues: fill,
      randomUUID: function () {
        var b = fill(new Uint8Array(16)), h = ''
        b[6] = (b[6] & 15) | 64
        b[8] = (b[8] & 63) | 128
        for (var i = 0; i < 16; i++) h += (b[i] < 16 ? '0' : '') + b[i].toString(16)
        return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20)
      },
    }
  }
  if (typeof G.AbortController === 'undefined') {
    G.AbortController = function () { this.signal = { aborted: false, addEventListener: n, removeEventListener: n } }
    G.AbortController.prototype.abort = function () { this.signal.aborted = true }
  }
})()`

/**
 * Runs after the renderer's bundle. Plain data in (JSON strings), a JSON
 * string out. The host's `linkHref` arrives as `__linkHref` and is taken out
 * of the global scope at once.
 */
const BOOT = `(function () {
  var G = globalThis
  var imports = {}
  var modules = {}
  var blocks = []
  var capabilities = []
  var manifest = null
  var page = null
  var linkHost = G.__linkHref
  delete G.__linkHref
  var links = {}
  var own = Object.prototype.hasOwnProperty
  function requireIn(spec) {
    var entry = own.call(imports, spec) ? imports[spec] : undefined
    var o = { __esModule: true }, k, v
    if (entry && entry.module !== undefined) {
      // A shared module: its own exports, as the import map's module gives them.
      v = own.call(modules, entry.module) ? modules[entry.module] : undefined
      if (!v) throw new Error('a block imports "' + spec + '", which the page does not provide')
      for (k in v) o[k] = v[k]
      return o
    }
    v = entry && entry.global ? G[entry.global] : undefined
    if (!v) throw new Error('a block imports "' + spec + '", which the page does not provide')
    for (k in v) o[k] = v[k]
    o.default = v
    return o
  }
  function evaluate(body, req) {
    var fn = (0, eval)('(function (require, module, exports) {\\n' + body + '\\n})')
    var m = { exports: {} }
    fn(req, m, m.exports)
    return m.exports
  }
  G.__setImports = function (json) { imports = JSON.parse(json) }
  G.__loadModule = function (shim, body) {
    modules[shim] = evaluate(body, function () { throw new Error('a shared module imports nothing') })
  }
  G.__loadBlock = function (blockType, body) {
    blocks.push({ blockType: blockType, module: evaluate(body, requireIn) })
  }
  G.__loadCapability = function (namespace, body) {
    capabilities.push({ namespace: namespace, module: evaluate(body, requireIn) })
  }
  G.__register = function (json) {
    manifest = JSON.parse(json)
    G.PWFabricStatic.registerBlocks(blocks)
    if (typeof G.PWFabricStatic.registerCapabilities === 'function') G.PWFabricStatic.registerCapabilities(capabilities)
  }
  G.__openPage = function (surfaceJson, optionsJson) {
    page = { surface: surfaceJson, options: optionsJson }
    links = {}
  }
  G.__render = function (variantJson) {
    var variant = JSON.parse(variantJson)
    var surface = JSON.parse(page.surface)
    var options = JSON.parse(page.options)
    if (variant.capabilities !== undefined) surface.capabilities = variant.capabilities
    if (variant.viewport !== undefined) options.viewport = variant.viewport
    options.blocks = manifest
    options.linkHref = function (href) {
      if (!Object.prototype.hasOwnProperty.call(links, href)) links[href] = linkHost(href)
      return links[href]
    }
    options.identity.onAction = function () {}
    options.address = { query: function () { return '' }, writeQuery: function () {}, notFound: function () {} }
    var r = G.PWFabricStatic.renderStatic(surface, options)
    return JSON.stringify({ html: r.html, failed: r.failed })
  }
})()`

/**
 * Loads isolated-vm; its reason when it cannot be (no prebuilt binary for this
 * platform and Node version, or the optional dependency was not installed).
 * `load` is the loader, replaced in tests.
 */
function loadIvm(load: () => unknown): { ivm: Ivm } | { reason: string } {
  try {
    const mod = load() as Ivm & { default?: Ivm }
    const ivm = mod && typeof mod.Isolate === 'function' ? mod : mod?.default
    if (!ivm || typeof ivm.Isolate !== 'function') return { reason: 'the module has no Isolate' }
    return { ivm }
  } catch (err) {
    return { reason: (err instanceof Error ? err.message : String(err)).split('\n')[0] ?? 'unknown' }
  }
}

export interface OpenPaintSandboxOptions {
  readonly limits?: Partial<PaintSandboxLimits>
  /** How isolated-vm is loaded; tests replace it to stand in for a platform without it. */
  readonly load?: () => unknown
}

/** A sandbox with the shims and the boot script in, or why there is none. */
export function openPaintSandbox(options: OpenPaintSandboxOptions = {}): PaintSandboxOpening {
  const found = loadIvm(options.load ?? ((): unknown => require('isolated-vm')))
  if ('reason' in found) return { unavailable: found.reason }
  const { ivm } = found
  const limits = paintSandboxLimits(options.limits)
  const isolate = new ivm.Isolate({ memoryLimit: limits.memoryLimitMb })
  const context = isolate.createContextSync()
  const global = context.global
  let host: (href: string) => string = (href) => href
  global.setSync('__linkHref', new ivm.Callback((href: string) => host(String(href))))
  // At most 64 KiB per call, as the web's getRandomValues allows.
  global.setSync('__randomHex', new ivm.Callback((n: number) => randomBytes(Math.max(0, Math.min(65_536, Math.floor(Number(n) || 0)))).toString('hex')))

  const run = (source: string, filename: string, timeout: number): unknown =>
    isolate.compileScriptSync(source, { filename }).runSync(context, { timeout, copy: true })
  const refs = new Map<string, import('isolated-vm').Reference<(...args: string[]) => unknown>>()
  const call = (name: string, timeout: number, ...args: string[]): unknown => {
    let ref = refs.get(name)
    if (!ref) {
      ref = global.getSync(name, { reference: true }) as import('isolated-vm').Reference<(...args: string[]) => unknown>
      refs.set(name, ref)
    }
    return ref.applySync(undefined, args, { timeout })
  }

  run(SHIMS, 'shims.js', limits.loadTimeoutMs)
  // The boot script reads (and removes) the host callback, so the renderer's bundle cannot name it.
  run(BOOT, 'boot.js', limits.loadTimeoutMs)

  let gone = false
  const sandbox: PaintSandbox = {
    get disposed(): boolean {
      return gone || isolate.isDisposed
    },
    evaluate: (source, filename = 'script.js') => run(source, filename, limits.loadTimeoutMs),
    setImports: (imports) => {
      call('__setImports', limits.loadTimeoutMs, JSON.stringify(Object.fromEntries(imports.map(({ specifier, ...to }) => [specifier, to]))))
    },
    loadModule: (shim, body) => {
      call('__loadModule', limits.loadTimeoutMs, shim, body)
    },
    loadBlock: (blockType, body) => {
      call('__loadBlock', limits.loadTimeoutMs, blockType, body)
    },
    loadCapability: (namespace, body) => {
      call('__loadCapability', limits.loadTimeoutMs, namespace, body)
    },
    register: (manifest) => {
      call('__register', limits.loadTimeoutMs, JSON.stringify(manifest))
    },
    openPage: (surfaceJson, optionsJson, linkHref) => {
      host = linkHref
      call('__openPage', limits.loadTimeoutMs, surfaceJson, optionsJson)
    },
    render: (variant = {}) => JSON.parse(call('__render', limits.renderTimeoutMs, JSON.stringify(variant)) as string) as PaintRender,
    dispose: () => {
      if (gone) return
      gone = true
      for (const ref of refs.values()) ref.release()
      refs.clear()
      if (!isolate.isDisposed) isolate.dispose()
    },
  }
  return { sandbox }
}
