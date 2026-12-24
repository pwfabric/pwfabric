/**
 * The block registry: where a mounted app's blocks come from.
 *
 * ONE interface, TWO sources. A standalone web page loads each page's block
 * modules at run time (`dynamicBlocks`: fetch, hash check, `blob:` import, done
 * by the renderer). A host that carries the blocks itself (an app-hosting shell, an embedding
 * widget) hands the engine modules it already has (`staticBlocks`): nothing
 * is fetched or evaluated from the app's folder.
 *
 * @module @pwfabric/runner/block-registry
 */
import type { DynamicBlockDescriptor } from '@pwfabric/contracts'
import { withAbsoluteModuleUrls, type JsonFetcher } from './load-envelope.js'
import { warmBlockModules } from './renderer.js'
import type { BlockManifest, PWFabricGlobal } from './types.js'

export interface BlockRegistry {
  readonly kind: 'dynamic' | 'static'
  /** The blocks' descriptors (definitions drive layout assembly and the edit policy). */
  descriptors(): Promise<BlockManifest>
  /** The block types this registry can draw. */
  types(): string[]
  /** Starts fetching what a page will need, without waiting. */
  warm(blocks: unknown): void
  /** Makes the page's block types drawable; settles when they are (never rejects). */
  prepare(blocks: unknown, fabric: PWFabricGlobal): Promise<void>
}

export type BlockLoadDecision = 'trusted' | 'isolated' | 'blocked'

/**
 * The decision when the host states none. A module needs an `integrity` (the
 * renderer verifies its bytes before evaluating them). Then the build's own
 * decision, written into the manifest (`execution`, contracts
 * `decideExecution`), is followed: `trusted` + `native` loads; `isolated` +
 * `view/1` loads too, because it is the display component the build
 * generated from a pack's data, not the pack's code; any other isolated
 * profile is blocked (no adapter in the page). A manifest without `execution`
 * (a host that does not write it) loads by integrity alone, as 4.x did.
 */
export function defaultBlockDecision(descriptor: DynamicBlockDescriptor): BlockLoadDecision {
  if (typeof descriptor.integrity !== 'string' || descriptor.integrity.trim() === '') return 'blocked'
  const execution = descriptor.execution
  if (!execution) return 'trusted'
  if (execution.mode === 'trusted' && execution.profile === 'native') return 'trusted'
  if (execution.mode === 'isolated' && execution.profile === 'view/1') return 'trusted'
  return 'blocked'
}

/**
 * Put a host-owned gate in front of a block registry. Only trusted modules
 * enter the page's JavaScript realm. `isolated` is treated as blocked until a
 * renderer-backed isolation adapter is integrated. A blocked type is taken
 * out of the page's tree, and said once on the console with its type, so a
 * page that lost a block is never silent about it.
 */
export function authorizedBlocks(registry: BlockRegistry, authorize: (descriptor: DynamicBlockDescriptor) => BlockLoadDecision | Promise<BlockLoadDecision>): BlockRegistry {
  let allowed: ReadonlySet<string> | null = null
  let decided: Promise<BlockManifest> | null = null
  const warned = new Set<string>()
  const descriptors = (): Promise<BlockManifest> => {
    decided ??= (async () => {
      const all = await registry.descriptors()
      if (new Set(all.map(d => d.blockType)).size !== all.length) throw Error('duplicate block descriptor')
      const decisions = await Promise.all(all.map(async descriptor => [descriptor.blockType, await authorize(descriptor)] as const))
      allowed = new Set(decisions.filter(([, decision]) => decision === 'trusted').map(([type]) => type))
      return all.filter(descriptor => allowed?.has(descriptor.blockType))
    })()
    decided.catch(() => { decided = null })
    return decided
  }
  /** The tree without the blocks of a type the host did not trust. */
  const filter = (nodes: unknown): unknown => Array.isArray(nodes) ? nodes.flatMap((node: unknown) => {
    if (!node || typeof node !== 'object') return []
    const item = node as { type?: unknown; children?: unknown }
    if (typeof item.type === 'string' && registry.types().includes(item.type) && !allowed?.has(item.type)) {
      if (!warned.has(item.type)) {
        warned.add(item.type)
        console.warn(`[pwapp] block type "${item.type}" is not drawn: the host did not trust its module`)
      }
      return []
    }
    return [{ ...item, ...(Array.isArray(item.children) ? { children: filter(item.children) } : {}) }]
  }) : nodes
  const prepare = async (blocks: unknown, fabric: PWFabricGlobal): Promise<void> => {
    await descriptors()
    await registry.prepare(filter(blocks), fabric)
  }
  return {
    kind: registry.kind,
    descriptors,
    types: () => registry.types().filter(type => allowed?.has(type) ?? false),
    warm: blocks => {
      // Only trusted modules are fetched ahead; before the decisions are in,
      // nothing executable is.
      if (allowed) registry.warm(filter(blocks))
      else if (registry.kind === 'static' && registry.types().length === 0) registry.warm(blocks)
    },
    prepare,
  }
}

/** Every block `type` in a block tree, once each. */
function typesIn(nodes: unknown, out = new Set<string>()): Set<string> {
  if (!Array.isArray(nodes)) return out
  for (const n of nodes as Array<{ type?: unknown; children?: unknown }>) {
    if (!n || typeof n !== 'object') continue
    if (typeof n.type === 'string' && n.type) out.add(n.type)
    typesIn(n.children, out)
  }
  return out
}

/** The standalone source: `<base>/manifest.json` and the modules it names, loaded by the renderer. */
export function dynamicBlocks(base: string, documentBase: string, fetchJson: JsonFetcher): BlockRegistry {
  const manifestAt = `${base.replace(/\/+$/, '')}/manifest.json`
  let loaded: Promise<BlockManifest> | null = null
  let known: BlockManifest = []
  const descriptors = (): Promise<BlockManifest> =>
    (loaded ??= fetchJson<BlockManifest>(manifestAt).then((m) => (known = withAbsoluteModuleUrls(m, new URL(manifestAt, documentBase).href))))
  return {
    kind: 'dynamic',
    descriptors,
    types: () => known.map((d) => d.blockType),
    warm: (blocks) => warmBlockModules(blocks, known),
    prepare: (blocks, fabric) => fabric.loadBlocks(blocks, known.filter(d => typesIn(blocks).has(d.blockType))),
  }
}

export interface StaticBlockModule {
  readonly Component?: unknown
  readonly default?: unknown
  readonly definition?: unknown
}

const carried = new WeakMap<object, number>()
let carriers = 0

/**
 * The host source: `loaders[type]()` gives the module the host carries for a block type. Each is loaded and
 * registered once, on first use. `descriptors` carry the definitions; their `moduleUrl` is never fetched, it only
 * names the module: `static:<type>#<n>`, one number per `loaders`, so two apps in one page that each carry a block of
 * the same type keep their own.
 */
export function staticBlocks(descriptors: BlockManifest, loaders: Readonly<Record<string, () => Promise<StaticBlockModule>>>): BlockRegistry {
  const carrier = carried.get(loaders) ?? ++carriers
  carried.set(loaders, carrier)
  const described: BlockManifest = descriptors.map((d) => ({ ...d, moduleUrl: `static:${d.blockType}#${carrier}`, integrity: '' }))
  const done = new Map<string, Promise<void>>()
  const failed = new Set<string>()
  // A module that arrived before the renderer defined the runtime (`__pwfabric_runtime`) waits here, and the next
  // `prepare` (which runs after the renderer) registers it: the load had settled, so it was never registered.
  const waiting = new Map<string, { Component: unknown; definition: unknown }>()
  const runtimeReady = (): boolean =>
    Boolean((globalThis as { __pwfabric_runtime?: { BlockModuleLoader?: unknown } }).__pwfabric_runtime?.BlockModuleLoader)
  const toRuntime = (type: string, entry: { Component: unknown; definition: unknown }): void => {
    const runtime = (globalThis as { __pwfabric_runtime?: { BlockModuleLoader?: { register(t: string, a: unknown, d?: DynamicBlockDescriptor): void } } }).__pwfabric_runtime
    if (runtime?.BlockModuleLoader) {
      waiting.delete(type)
      runtime.BlockModuleLoader.register(type, entry, described.find((d) => d.blockType === type))
    } else waiting.set(type, entry)
  }
  // A load that fails is forgotten, so the next one retries: a head start (`warm`) may run before the renderer has
  // seeded what a block module imports (its JSX runtime), and `prepare` runs after it.
  const register = (type: string, quiet = false): Promise<void> => {
    let p = done.get(type)
    if (!p) {
      const load = Object.hasOwn(loaders, type) && described.some(d => d.blockType === type) ? loaders[type] : undefined
      p = load
        ? load().then(
            (mod) => {
              const Component = mod.Component ?? mod.default
              if (typeof Component !== 'function') {
                console.warn(`[pwapp] the host's module for block "${type}" exports no component`)
                return
              }
              toRuntime(type, { Component, definition: mod.definition && typeof mod.definition === 'object' ? mod.definition : null })
            },
            (err: unknown) => {
              done.delete(type)
              failed.add(type)
              if (!quiet) console.warn(`[pwapp] the host's module for block "${type}" could not be loaded`, err)
            }
          )
        : Promise.resolve()
      done.set(type, p)
    }
    return p
  }
  return {
    kind: 'static',
    descriptors: async () => described,
    types: () => descriptors.map((d) => d.blockType),
    // a head start: the modules of a page start loading now (the same load `prepare` waits for later)
    warm: (blocks) => {
      // NEVER BEFORE THE RUNTIME EXISTS. A host module may need what the
      // renderer seeds (its JSX runtime) when it is evaluated; evaluated
      // early it fails, and the browser's module map keeps that failure: every
      // later import() rejects the same way, and the renderer fell back to
      // fetching `static:<type>`. Without the runtime, the head start waits
      // for `prepare`, which runs after the renderer.
      if (!runtimeReady()) return
      for (const type of typesIn(blocks)) void register(type, true)
    },
    prepare: async (blocks) => {
      await Promise.all(
        [...typesIn(blocks)].map(async (type) => {
          await register(type)
          // a head start that failed (the renderer was not ready yet) is tried again, now loudly
          if (failed.delete(type)) await register(type)
          // one that loaded before the runtime was there is registered now
          const entry = waiting.get(type)
          if (entry) toRuntime(type, entry)
        })
      )
    },
  }
}
