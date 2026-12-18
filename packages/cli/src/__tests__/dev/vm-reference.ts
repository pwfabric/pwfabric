/**
 * TEST ONLY: the first paint's old in-process path (`node:vm`), kept as the
 * reference the isolated sandbox is compared with. It implements the same
 * `PaintSandbox` interface, so a build can be painted through either and the
 * HTML compared. It has no isolation and is never shipped.
 */
import vm from 'node:vm'
import type { PaintRender, PaintSandbox, PaintSandboxOpening, PaintVariant } from '../../dev/paint-sandbox.js'

interface Renderer {
  registerBlocks(blocks: readonly { blockType: string; module: Record<string, unknown> }[]): void
  renderStatic(surface: unknown, options: Record<string, unknown>): PaintRender
}

export function openVmReference(): PaintSandboxOpening {
  const box: Record<string, unknown> = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    structuredClone,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    AbortController,
    Intl,
    crypto: globalThis.crypto,
  }
  box['globalThis'] = box
  box['self'] = box
  const context = vm.createContext(box)
  let imports: Record<string, string> = {}
  let manifest: unknown = null
  let page: { surface: string; options: string; linkHref: (href: string) => string } | null = null
  const blocks: { blockType: string; module: Record<string, unknown> }[] = []
  const requireIn = (specifier: string): unknown => {
    const name = imports[specifier]
    const value = name ? (box[name] as Record<string, unknown> | undefined) : undefined
    if (!value) throw new Error(`a block imports "${specifier}", which the page does not provide`)
    return { __esModule: true, ...value, default: value }
  }
  let disposed = false
  const sandbox: PaintSandbox = {
    get disposed() {
      return disposed
    },
    evaluate: (source, filename = 'script.js') => vm.runInContext(source, context, { filename }),
    setImports: (list) => {
      imports = Object.fromEntries(list.map((i) => [i.specifier, i.global]))
    },
    loadBlock: (blockType, body) => {
      const fn = vm.runInContext(`(function (require, module, exports) {\n${body}\n})`, context) as (r: typeof requireIn, m: { exports: Record<string, unknown> }, e: Record<string, unknown>) => void
      const module = { exports: {} as Record<string, unknown> }
      fn(requireIn, module, module.exports)
      blocks.push({ blockType, module: module.exports })
    },
    register: (m) => {
      manifest = m
      ;(box['PWFabricStatic'] as Renderer).registerBlocks(blocks)
    },
    openPage: (surface, options, linkHref) => {
      page = { surface, options, linkHref }
    },
    render: (variant: PaintVariant = {}) => {
      if (!page) throw new Error('no page is open')
      const surface = JSON.parse(page.surface) as Record<string, unknown>
      const options = JSON.parse(page.options) as Record<string, unknown> & { identity: Record<string, unknown>; viewport?: string }
      if (variant.capabilities !== undefined) surface['capabilities'] = variant.capabilities
      if (variant.viewport !== undefined) options.viewport = variant.viewport
      options['blocks'] = manifest
      options['linkHref'] = page.linkHref
      options.identity['onAction'] = () => undefined
      options['address'] = { query: () => '', writeQuery: () => undefined, notFound: () => undefined }
      const r = (box['PWFabricStatic'] as Renderer).renderStatic(surface, options)
      return JSON.parse(JSON.stringify({ html: r.html, failed: r.failed })) as PaintRender
    },
    dispose: () => {
      disposed = true
    },
  }
  return { sandbox }
}
