/**
 * Dynamic Block Module Loader
 *
 * Loads third-party block ESM modules at runtime via dynamic import().
 * extends to first-party packs — the loader now SHA-256 hash
 * checks the bundle bytes against `descriptor.integrity` before evaluation
 * and discovers both the component and the BlockDefinition under stable
 * export names (`Component` + `definition`) emitted by the bundle wrapper.
 *
 * @module @pwfabric/runtime/render/dynamic-block-loader
 */

import type { BlockDefinition } from '@pwfabric/core'
import type { DynamicBlockDescriptor } from '@pwfabric/contracts'
import type { BlockComponent } from './types.js'
import { componentFromMount, isMountModule } from './mount-adapter.js'
import { verifyIntegrity } from './integrity.js'
import { moduleKeyOf } from './module-key.js'

export { verifyIntegrity }

// ============================================================
// TYPES
// ============================================================

export interface LoadedAtom {
  readonly Component: BlockComponent
  readonly definition: BlockDefinition | null
}

interface CachedModule {
  readonly blockType: string
  readonly component: BlockComponent
  readonly definition: BlockDefinition | null
  readonly loadedAt: number
}

interface BlockModule {
  readonly default?: BlockComponent
  readonly component?: BlockComponent
  readonly render?: BlockComponent
  /** wrapper convention */
  readonly Component?: BlockComponent
  readonly definition?: BlockDefinition
}

// ============================================================
// MODULE LOADER
// ============================================================

/**
 * Singleton loader for dynamic block ESM modules.
 *
 * - Caches loaded modules by block type AND content (`moduleKeyOf`): two apps
 *   in one page may each have a block of the same type with other code
 * - Deduplicates concurrent requests for the same module
 * - Provides preload for fire-and-forget pre-fetching
 */
class BlockModuleLoaderImpl {
  private readonly cache = new Map<string, CachedModule>()
  /** Modules registered for a type with no descriptor: they answer for each one that has no module of its own. */
  private readonly byType = new Map<string, CachedModule>()
  private readonly pending = new Map<string, Promise<LoadedAtom>>()
  private readonly sizedListeners = new Set<() => void>()

  /**
   * Load a dynamic block module and return its component.
   */
  async load(descriptor: DynamicBlockDescriptor): Promise<BlockComponent> {
    const atom = await this.loadAtom(descriptor)
    return atom.Component
  }

  /**
   * load both the component and the BlockDefinition. Hash-checks
   * the bundle bytes against `descriptor.integrity` before evaluation.
   */
  async loadAtom(descriptor: DynamicBlockDescriptor): Promise<LoadedAtom> {
    // Check cache
    const key = moduleKeyOf(descriptor)
    const cached = this.find(descriptor)
    if (cached) return { Component: cached.component, definition: cached.definition }

    // Check pending (dedup concurrent requests). By address too: the same bytes
    // asked of two addresses are two requests, and one that fails is not the other's.
    const request = `${key}\u0000${descriptor.moduleUrl}`
    const inflight = this.pending.get(request)
    if (inflight) return inflight

    const promise = this.doLoad(descriptor)
    this.pending.set(request, promise)

    try {
      const atom = await promise
      this.cache.set(key, {
        blockType: descriptor.blockType,
        component: atom.Component,
        definition: atom.definition,
        loadedAt: Date.now(),
      })
      // A block that declares its sizing changes how its WRAPPER is laid out,
      // and the wrapper is drawn by the parent before the module arrived. Tell
      // the renderers, so the parent draws it again with the declaration.
      if (atom.Component.sizing !== undefined) for (const l of [...this.sizedListeners]) l()
      return atom
    } finally {
      this.pending.delete(request)
    }
  }

  /**
   * A module already evaluated by the host, put in the cache as if it had
   * been loaded: the build's static first paint renders a page outside a
   * browser, where nothing can be fetched or imported, and draws each block
   * from what it registered here. A browser never calls it — its modules come
   * through {@link loadAtom}, hash-checked.
   *
   * With a `descriptor` the module is that descriptor's only (a host that
   * carries an app's blocks, `staticBlocks`). Without one it answers for the
   * type, for every descriptor that has no module of its own.
   */
  register(blockType: string, atom: LoadedAtom, descriptor?: DynamicBlockDescriptor): void {
    const entry = { blockType, component: atom.Component, definition: atom.definition, loadedAt: Date.now() }
    if (descriptor) this.cache.set(moduleKeyOf(descriptor), entry)
    else this.byType.set(blockType, entry)
  }

  /**
   * The module of a descriptor. Of a type alone: the one registered for the
   * type, else the last one loaded under that name, by whichever app.
   */
  private find(block: string | DynamicBlockDescriptor): CachedModule | undefined {
    if (typeof block !== 'string') return this.cache.get(moduleKeyOf(block)) ?? this.byType.get(block.blockType)
    return this.byType.get(block) ?? [...this.cache.values()].reverse().find((m) => m.blockType === block)
  }

  /**
   * Preload multiple block modules (fire-and-forget).
   */
  preload(descriptors: readonly DynamicBlockDescriptor[]): void {
    for (const descriptor of descriptors) {
      if (!this.find(descriptor)) {
        this.loadAtom(descriptor).catch(() => {
          // Preload failure is non-fatal
        })
      }
    }
  }

  /**
   * Called when a module that declares `sizing` has loaded. Returns the
   * unsubscribe.
   */
  subscribeSized(listener: () => void): () => void {
    this.sizedListeners.add(listener)
    return () => {
      this.sizedListeners.delete(listener)
    }
  }

  /**
   * Check if a block module is already loaded. Ask with the descriptor: a type
   * alone does not say which app's module is meant.
   */
  isLoaded(block: string | DynamicBlockDescriptor): boolean {
    return this.find(block) !== undefined
  }

  /**
   * Synchronously get a cached block component, or null if not yet loaded.
   */
  getSync(block: string | DynamicBlockDescriptor): BlockComponent | null {
    return this.find(block)?.component ?? null
  }

  /**
   * Synchronously get the cached block definition, or null if not yet loaded
   * (or the bundle did not export one).
   */
  getDefinitionSync(block: string | DynamicBlockDescriptor): BlockDefinition | null {
    return this.find(block)?.definition ?? null
  }

  /**
   * Invalidate the cache for one descriptor's module, every module of a block
   * type, or all blocks.
   */
  invalidate(block?: string | DynamicBlockDescriptor): void {
    if (typeof block === 'object') {
      this.cache.delete(moduleKeyOf(block))
    } else if (block) {
      this.byType.delete(block)
      for (const [key, m] of this.cache) if (m.blockType === block) this.cache.delete(key)
    } else {
      this.byType.clear()
      this.cache.clear()
    }
  }

  private async doLoad(descriptor: DynamicBlockDescriptor): Promise<LoadedAtom> {
    const LOAD_TIMEOUT_MS = 10_000

    const fetchAndImport = async (): Promise<BlockModule> => {
      // integrity is required before evaluation. We fetch the
      // bundle, hash-verify the bytes against `descriptor.integrity`, and
      // only then create a Blob URL and feed it to `import()`. Skipping
      // this would let a CDN-side compromise execute attacker code under
      // our origin.
      // A plain CORS fetch (same-origin credentials: none leave for another
      // origin) — exactly the request `<link rel="preload" as="fetch"
      // crossorigin>` makes, so a shell's or the runner's preload of the
      // module answers it instead of a second download (pwapp-format §2.1).
      const res = await fetch(descriptor.moduleUrl)
      if (!res.ok) {
        throw new Error(`Bundle fetch failed for ${descriptor.blockType}: ${res.status}`)
      }
      const bytes = await res.arrayBuffer()
      await verifyIntegrity(bytes, descriptor.integrity, descriptor.blockType)

      const blob = new Blob([bytes], { type: 'text/javascript' })
      const blobUrl = URL.createObjectURL(blob)
      try {
        return (await import(/* webpackIgnore: true */ blobUrl)) as BlockModule
      } finally {
        URL.revokeObjectURL(blobUrl)
      }
    }

    const loadPromise = fetchAndImport()
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`Module load timed out after ${LOAD_TIMEOUT_MS / 1000}s`)),
        LOAD_TIMEOUT_MS
      )
    )

    const mod = await Promise.race([loadPromise, timeoutPromise])

    // wrapper convention emits `Component` + `definition`; a framework-neutral
    // block emits `mount` (and `html`, `sizing`) instead (mount-adapter.tsx).
    const component = typeof mod.Component === 'function' ? mod.Component : isMountModule(mod) ? componentFromMount(mod) : undefined
    if (!component || typeof component !== 'function') {
      throw new Error(`Module at ${descriptor.moduleUrl} does not export a valid block component`)
    }
    const definition: BlockDefinition | null =
      mod.definition && typeof mod.definition === 'object' ? mod.definition : null

    return { Component: component, definition }
  }
}

// ============================================================
// HASH VERIFICATION
// ============================================================

/**
 * Singleton instance
 */
export const BlockModuleLoader = new BlockModuleLoaderImpl()
