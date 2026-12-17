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
import { verifyIntegrity } from './render/dynamic-block-loader.js'

interface Registered {
  readonly helpers: ReadonlyMap<string, CapabilityHelper>
  readonly actions: ReadonlyMap<string, CapabilityAction>
}

const registry = new Map<string, Registered>()

/** The functions of a record that are named as the contract allows. */
function membersOf<F>(record: unknown): Map<string, F> {
  const out = new Map<string, F>()
  if (!record || typeof record !== 'object') return out
  for (const [name, fn] of Object.entries(record as Record<string, unknown>)) {
    if (typeof fn === 'function' && CAPABILITY_MEMBER_PATTERN.test(name)) out.set(name, fn as F)
  }
  return out
}

/**
 * Puts a capability's module on the page under its namespace. A second
 * module under the same namespace replaces the first (a page loads each
 * namespace once; the build refuses two packs that claim one).
 */
export function registerCapability(namespace: string, mod: CapabilityModule): void {
  if (!CAPABILITY_NAMESPACE_PATTERN.test(namespace)) throw new Error(`capability namespace "${namespace}" is not one an app can write (a-z, 0-9, _; starting with a letter)`)
  registry.set(namespace, { helpers: membersOf<CapabilityHelper>(mod.helpers), actions: membersOf<CapabilityAction>(mod.actions) })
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
 * Settles when all are in; a module that fails is reported on the console and
 * left out (an expression or action that names it then fails on its own).
 */
export async function loadCapabilities(descriptors: readonly CapabilityModuleDescriptor[]): Promise<void> {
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
          registerCapability(d.namespace, (await import(/* webpackIgnore: true */ url)) as CapabilityModule)
        } finally {
          URL.revokeObjectURL(url)
        }
      } catch (err) {
        console.error(`[pwfabric] capability "${d.namespace}" could not be loaded:`, err)
      }
    })
  )
}
