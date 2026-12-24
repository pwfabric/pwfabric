/**
 * Connector Module Loader
 *
 * Mirror of `BlockModuleLoader` (render/dynamic-block-loader.ts) for
 * kind='connector' / kind='provider' atom bundles: fetches the ESM bundle
 * from `bundleUrl`, SHA-256 verifies the bytes against
 * `descriptor.integrity` BEFORE evaluation (same security boundary as block
 * bundles — a CDN-side compromise must not execute under our origin), then
 * imports it via a Blob URL and resolves the engine FACTORY under the
 * stable export convention (`createConnector`, `default` fallback) — or the
 * export the descriptor names: a provider's facets share one module per
 * vendor, which is fetched, verified and evaluated once for all of them.
 *
 * Error isolation: a failed load never throws out of `tryLoad` — the
 * failure reason is recorded per engine (`getFailure`) so the registry can
 * mark its entry failed and consumers degrade honestly. `load` (the raw
 * form) rejects for callers that want the exception.
 *
 * @module @pwfabric/runtime/connectors/module-loader
 */

import { verifyIntegrity } from '../render/integrity.js'
import type {
  ConnectorEngineDescriptor,
  ConnectorEngineFactory,
  ConnectorEngineModule,
} from './types.js'

// ============================================================
// TYPES
// ============================================================

/**
 * Evaluates verified bundle bytes into a module namespace. Injectable so
 * tests (and non-browser hosts) can substitute the Blob-URL `import()`
 * step, which only exists in browsers.
 */
export type ConnectorModuleEvaluator = (
  bytes: ArrayBuffer,
  descriptor: ConnectorEngineDescriptor
) => Promise<ConnectorEngineModule>

interface CachedEngineModule {
  readonly id: string
  readonly factory: ConnectorEngineFactory
  readonly loadedAt: number
}

/**
 * Which engine a descriptor names: its id, the bytes that hold it and the
 * export it is there. An id alone is a name inside one app.
 */
function engineKeyOf(d: ConnectorEngineDescriptor): string {
  return [d.id, d.integrity.trim() || d.bundleUrl, d.export ?? ''].join('\u0000')
}

const LOAD_TIMEOUT_MS = 10_000

// ============================================================
// DEFAULT EVALUATOR (browser Blob-URL import)
// ============================================================

async function blobImportEvaluator(
  bytes: ArrayBuffer,
  _descriptor: ConnectorEngineDescriptor
): Promise<ConnectorEngineModule> {
  const blob = new Blob([bytes], { type: 'text/javascript' })
  const blobUrl = URL.createObjectURL(blob)
  try {
    return (await import(/* webpackIgnore: true */ blobUrl)) as ConnectorEngineModule
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}

// ============================================================
// MODULE LOADER
// ============================================================

/**
 * Loader for connector-engine ESM bundles.
 *
 * - Caches loaded factories by atom id AND content (`engineKeyOf`): two apps
 *   in one page may each have an engine of the same id with other code, and
 *   an engine is handed its own app's access token
 * - Deduplicates concurrent requests for the same engine
 * - Records the last failure reason per engine (does NOT poison the cache
 *   — a later retry is allowed and clears the failure on success)
 */
export class ConnectorModuleLoaderImpl {
  private readonly cache = new Map<string, CachedEngineModule>()
  private readonly pending = new Map<string, Promise<ConnectorEngineFactory>>()
  /** Evaluated modules by address and hash: the facets of one vendor module share it. */
  private readonly modules = new Map<string, Promise<ConnectorEngineModule>>()
  private readonly failures = new Map<string, { readonly id: string; readonly reason: string }>()
  private readonly evaluate: ConnectorModuleEvaluator

  constructor(options?: { readonly evaluate?: ConnectorModuleEvaluator }) {
    this.evaluate = options?.evaluate ?? blobImportEvaluator
  }

  /**
   * Load a connector engine bundle and return its factory. Rejects on
   * failure (fetch / integrity / export shape / timeout) after recording
   * the reason — see `tryLoad` for the non-throwing form.
   */
  async load(descriptor: ConnectorEngineDescriptor): Promise<ConnectorEngineFactory> {
    const key = engineKeyOf(descriptor)
    const cached = this.cache.get(key)
    if (cached) return cached.factory

    // By address too: the same bytes asked of two addresses are two requests,
    // and one that fails is not the other's.
    const request = `${key}\u0000${descriptor.bundleUrl}`
    const inflight = this.pending.get(request)
    if (inflight) return inflight

    const promise = this.doLoad(descriptor)
    this.pending.set(request, promise)

    try {
      const factory = await promise
      this.cache.set(key, { id: descriptor.id, factory, loadedAt: Date.now() })
      this.failures.delete(key)
      return factory
    } catch (err) {
      this.failures.set(key, { id: descriptor.id, reason: err instanceof Error ? err.message : String(err) })
      throw err
    } finally {
      this.pending.delete(request)
    }
  }

  /**
   * Non-throwing load: `null` on failure, with the reason retrievable via
   * `getFailure(descriptor)`.
   */
  async tryLoad(descriptor: ConnectorEngineDescriptor): Promise<ConnectorEngineFactory | null> {
    try {
      return await this.load(descriptor)
    } catch {
      return null
    }
  }

  /**
   * Whether an engine's factory is already cached. Ask with the descriptor:
   * an atom id alone answers for any app's engine of that id.
   */
  isLoaded(engine: string | ConnectorEngineDescriptor): boolean {
    if (typeof engine !== 'string') return this.cache.has(engineKeyOf(engine))
    return [...this.cache.values()].some((m) => m.id === engine)
  }

  /** Last recorded failure reason of an engine (of an atom id: the last one under it), or null. */
  getFailure(engine: string | ConnectorEngineDescriptor): string | null {
    if (typeof engine !== 'string') return this.failures.get(engineKeyOf(engine))?.reason ?? null
    return [...this.failures.values()].reverse().find((f) => f.id === engine)?.reason ?? null
  }

  /** Invalidate cache (and failure record) for one engine, every engine of an atom id, or all. */
  invalidate(engine?: string | ConnectorEngineDescriptor): void {
    if (typeof engine === 'object') {
      this.cache.delete(engineKeyOf(engine))
      this.failures.delete(engineKeyOf(engine))
    } else if (engine) {
      for (const [key, m] of this.cache) if (m.id === engine) this.cache.delete(key)
      for (const [key, f] of this.failures) if (f.id === engine) this.failures.delete(key)
    } else {
      this.cache.clear()
      this.failures.clear()
    }
    this.modules.clear()
  }

  private async doLoad(descriptor: ConnectorEngineDescriptor): Promise<ConnectorEngineFactory> {
    const fetchAndEvaluate = async (): Promise<ConnectorEngineModule> => {
      const res = await fetch(descriptor.bundleUrl, { credentials: 'omit' })
      if (!res.ok) {
        throw new Error(`Bundle fetch failed for ${descriptor.id}: ${res.status}`)
      }
      const bytes = await res.arrayBuffer()
      // Same law as block bundles: integrity is verified BEFORE evaluation.
      await verifyIntegrity(bytes, descriptor.integrity, descriptor.id)
      return this.evaluate(bytes, descriptor)
    }

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`Module load timed out after ${LOAD_TIMEOUT_MS / 1000}s`)),
        LOAD_TIMEOUT_MS
      )
    )

    // One evaluation per module: the facets of a vendor module ask for the
    // same address and hash. A failed load is not kept, so a retry fetches again.
    const moduleKey = `${descriptor.integrity} ${descriptor.bundleUrl}`
    let loading = this.modules.get(moduleKey)
    if (!loading) {
      loading = fetchAndEvaluate()
      this.modules.set(moduleKey, loading)
      loading.catch(() => {
        if (this.modules.get(moduleKey) === loading) this.modules.delete(moduleKey)
      })
    }
    const mod = await Promise.race([loading, timeoutPromise])

    if (descriptor.export !== undefined) {
      const named = Object.prototype.hasOwnProperty.call(mod, descriptor.export) ? mod[descriptor.export] : undefined
      if (typeof named !== 'function') {
        throw new Error(`Module at ${descriptor.bundleUrl} does not export the engine "${descriptor.export}"`)
      }
      return named
    }
    const factory = mod.createConnector ?? mod.default
    if (typeof factory !== 'function') {
      throw new Error(
        `Module at ${descriptor.bundleUrl} does not export a connector factory ` +
          `(expected 'createConnector' or a default function export)`
      )
    }
    return factory
  }
}

/**
 * Create a loader with injectable evaluation (tests / non-browser hosts).
 */
export function createConnectorModuleLoader(options?: {
  readonly evaluate?: ConnectorModuleEvaluator
}): ConnectorModuleLoaderImpl {
  return new ConnectorModuleLoaderImpl(options)
}

/**
 * Singleton instance — mirrors `BlockModuleLoader`.
 */
export const ConnectorModuleLoader = new ConnectorModuleLoaderImpl()
