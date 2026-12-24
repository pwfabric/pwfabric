/**
 * Capability modules on a page (contracts `capability-module.ts`): the
 * registry expressions and the `capability` action read, and the loader that
 * fills it from the build's `capabilities/manifest.json`.
 *
 * A module is fetched, its bytes verified against the descriptor's
 * `integrity`, and only then evaluated, as a block module is. A descriptor
 * whose execution decision is absent or not `trusted`/`native` is not loaded
 * (fail closed): a capability has no isolated profile.
 *
 * @module @pwfabric/runtime/capability-modules
 */
import {
  CAPABILITY_MEMBER_PATTERN,
  CAPABILITY_NAMESPACE_PATTERN,
  type CapabilityAction,
  type CapabilityHelper,
  type CapabilityModule,
  type CapabilityModuleDescriptor,
} from '@pwfabric/contracts'
import { verifyIntegrity } from './render/integrity.js'

interface Registered {
  readonly helpers: ReadonlyMap<string, CapabilityHelper>
  readonly actions: ReadonlyMap<string, CapabilityAction>
}

/**
 * The capability modules ONE APP loaded. A namespace is a name inside one
 * app (the build refuses two packs that claim it there), and two apps in one
 * page may each have a `tax` with other code: what an app's expressions and
 * actions name is looked up in its own scope, never in the page's registry.
 */
export interface CapabilityScope {
  /** A helper of the app's capability `namespace`, or undefined. */
  helper(namespace: string, name: string): CapabilityHelper | undefined
  /** An action of the app's capability `namespace`, or undefined. */
  action(namespace: string, name: string): CapabilityAction | undefined
  /** Whether the app has the namespace. */
  has(namespace: string): boolean
}

const scopeOf = (modules: ReadonlyMap<string, Registered>): CapabilityScope => ({
  helper: (namespace, name) => modules.get(namespace)?.helpers.get(name),
  action: (namespace, name) => modules.get(namespace)?.actions.get(name),
  has: (namespace) => modules.has(namespace),
})

const registry = new Map<string, Registered>()

/** The page's registry as a scope: what is read by an app that was given none of its own. */
export const PAGE_CAPABILITIES: CapabilityScope = scopeOf(registry)

/** The functions of a record that are named as the contract allows. */
function membersOf<F>(record: unknown): Map<string, F> {
  const out = new Map<string, F>()
  if (!record || typeof record !== 'object') return out
  for (const [name, fn] of Object.entries(record as Record<string, unknown>)) {
    if (typeof fn === 'function' && CAPABILITY_MEMBER_PATTERN.test(name)) out.set(name, fn as F)
  }
  return out
}

function registeredOf(namespace: string, mod: CapabilityModule): Registered {
  if (!CAPABILITY_NAMESPACE_PATTERN.test(namespace)) throw new Error(`capability namespace "${namespace}" is not one an app can write (a-z, 0-9, _; starting with a letter)`)
  return { helpers: membersOf<CapabilityHelper>(mod.helpers), actions: membersOf<CapabilityAction>(mod.actions) }
}

/**
 * Puts a capability's module on the page under its namespace, for every
 * surface drawn without a scope of its own. A second module under the same
 * namespace replaces the first.
 */
export function registerCapability(namespace: string, mod: CapabilityModule): void {
  registry.set(namespace, registeredOf(namespace, mod))
}

/** A registered helper, or undefined. */
export function capabilityHelper(namespace: string, name: string): CapabilityHelper | undefined {
  return registry.get(namespace)?.helpers.get(name)
}

/** A registered action, or undefined. */
export function capabilityAction(namespace: string, name: string): CapabilityAction | undefined {
  return registry.get(namespace)?.actions.get(name)
}

/** Whether a namespace is on the page. */
export function hasCapability(namespace: string): boolean {
  return registry.has(namespace)
}

/** Empties the registry (tests; a host that mounts another app). */
export function clearCapabilities(): void {
  registry.clear()
}

/**
 * Fetches, verifies and registers every capability module the build named.
 * Settles when all are in, with the app's own scope: the renderer is given it
 * (`capabilityScope`), so another app in the page never answers for this one.
 * A module that fails is reported on the console and left out (an expression
 * or action that names it then fails on its own).
 *
 * The page's registry is filled too, for a surface drawn without a scope;
 * there the last module of a namespace wins, whichever app it is of.
 */
export async function loadCapabilities(descriptors: readonly CapabilityModuleDescriptor[]): Promise<CapabilityScope> {
  const own = new Map<string, Registered>()
  await Promise.all(
    descriptors.map(async (d) => {
      try {
        // Fail closed: a descriptor without the build's decision, or with any other, is not loaded.
        if (!d.execution || d.execution.mode !== 'trusted' || d.execution.profile !== 'native') {
          console.warn(`[pwfabric] capability "${d.namespace}" is not loaded: the build did not decide it is trusted native code`)
          return
        }
        const res = await fetch(d.moduleUrl)
        if (!res.ok) throw new Error(`fetch failed: ${res.status}`)
        const bytes = await res.arrayBuffer()
        await verifyIntegrity(bytes, d.integrity, `capability:${d.namespace}`)
        const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }))
        try {
          const loaded = registeredOf(d.namespace, (await import(/* webpackIgnore: true */ url)) as CapabilityModule)
          own.set(d.namespace, loaded)
          registry.set(d.namespace, loaded)
        } finally {
          URL.revokeObjectURL(url)
        }
      } catch (err) {
        console.error(`[pwfabric] capability "${d.namespace}" could not be loaded:`, err)
      }
    })
  )
  return scopeOf(own)
}
