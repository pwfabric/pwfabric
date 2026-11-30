/**
 * Platform Capability Definitions
 *
 * Canonical capability taxonomy.
 * - persistence replaces data + state (merged)
 * - interaction replaces behaviors (Tier 2)
 * - entities is the canonical form write path
 *
 * platform/auth phantom capability removed — real auth
 * enforcement lives in JWT middleware (requireAuthenticated()), not
 * the capability system.
 *
 * platform/input retired — form submissions flow through
 * platform/entities (entity_records), hard cutover, no fallback.
 *
 * Active capabilities: persistence, entities, navigation, interaction.
 *
 * Its own subpath, out of the package root: these are declarations a host's
 * registry and its tooling read, with config schemas built by
 * `@pwfabric/core/config-schema`. A visitor's page runs none of it, and the
 * root is what every page carries whole (embed.js exposes it to blocks).
 *
 * @module @pwfabric/runtime/platform-capabilities
 */

import { defineCapability, defineContract, anySchema } from '@pwfabric/core'
import type { Capability } from '@pwfabric/contracts'
import type { CapabilityRegistry } from '../registry.js'
import { createDataService } from '../data/manager.js'

// ============================================================
// PASSTHROUGH CONTRACT
// ============================================================

/**
 * A passthrough contract for declaration-only capabilities.
 * Accepts any input and produces any output with no validation.
 * Used by: persistence, navigation, interaction, entities.
 */
const passthroughContract = defineContract()
  .id('platform/passthrough')
  .name('Platform Passthrough')
  .description('Passthrough contract for platform capability declarations')
  .state('stable')
  .input(anySchema())
  .output(anySchema())
  .build()

// ============================================================
// PLATFORM CAPABILITY DEFINITIONS
// ============================================================

/**
 * Persistence capability
 *
 * Merges former data + state capabilities.
 * Provides data fetching, mutation, persistence operations, and
 * client-side state management.
 */
export const persistenceCapability = defineCapability()
  .id('platform/persistence')
  .name('Data & State Persistence')
  .description('Data fetching, mutation, persistence operations, and client-side state management')
  .version('1.0.0')
  .state('stable')
  .tags(['data', 'state', 'persistence', 'api'])
  .contract(passthroughContract)
  .execute(async (config) => {
    // A page's persistence config is read by the renderer (its sources, state,
    // behaviors, urlState, sessionState); nothing here tunes the data service.
    void config
    return createDataService({})
  })
  .build()

/**
 * Navigation capability
 *
 * Declares that the app has pages to move between. The router is the runner's.
 * Renamed from routingCapability (platform/routing) to avoid confusion with framework-level routing.
 */
export const navigationCapability = defineCapability()
  .id('platform/navigation')
  .name('Navigation')
  .description('Multi-page surface navigation')
  .version('1.0.0')
  .state('stable')
  .tags(['navigation', 'routing', 'url'])
  .contract(passthroughContract)
  // Routing is the runner's and the build's: the app's links are relative and
  // its router writes them (envelope §3). Nothing here resolves a path.
  .execute(async () => ({ success: true }))
  .build()

/**
 * Interaction capability
 *
 * Replaces former behaviors capability.
 * Provides event-driven interaction rules for dynamic surfaces.
 */
export const interactionCapability = defineCapability()
  .id('platform/interaction')
  .name('Interaction Rules')
  .description(
    'Event-driven interaction rules — attach triggers and actions to surface events for interactive, dynamic surfaces'
  )
  .version('1.0.0')
  .state('stable')
  .tags(['interaction', 'events', 'automation'])
  .contract(passthroughContract)
  .execute(async () => ({ success: true }))
  .build()

/**
 * Entities capability — NEW Tier 1 capability.
 *
 * Schema-driven entity definitions, CRUD store, and connector abstraction.
 */
export const entitiesCapability = defineCapability()
  .id('platform/entities')
  .name('Entity System')
  .description('Schema-driven entity definitions, CRUD store, connector abstraction')
  .version('1.0.0')
  .state('stable')
  .tags(['entities', 'schema', 'crud'])
  .contract(passthroughContract)
  .execute(async () => ({ success: true }))
  .build()

// ============================================================
// AGGREGATE EXPORTS
// ============================================================

/**
 * All platform capabilities as an array.
 *
 * SOURCE OF TRUTH — derive all other lists from this array (below).
 * platform/auth removed (phantom capability).
 * routing renamed to navigation.
 * platform/input removed — form writes flow through platform/entities.
 */
export const platformCapabilities: readonly Capability[] = [
  persistenceCapability,
  entitiesCapability,
  navigationCapability,
  interactionCapability,
] as const

/**
 * Canonical capability IDs — derived from the `platformCapabilities` array.
 *
 * Drift-proof: if `platformCapabilities` changes, this updates automatically.
 * Consumers should import this constant rather than hardcoding the list.
 */
export const CANONICAL_CAPABILITY_IDS: readonly string[] = platformCapabilities.map((c) => c.id)

/**
 * Canonical capability count. Should remain 4 until a governance-approved
 * change adds/removes a capability (dropped platform/input).
 */
export const CAPABILITY_COUNT: number = platformCapabilities.length

/**
 * Register all platform capabilities with a registry
 *
 * @param registry - The capability registry to register with
 * @returns An object with successfully registered IDs and any errors
 */
export function registerPlatformCapabilities(registry: CapabilityRegistry): {
  registered: readonly string[]
  errors: readonly { id: string; error: string }[]
} {
  const registered: string[] = []
  const errors: { id: string; error: string }[] = []

  for (const capability of platformCapabilities) {
    const result = registry.register(capability)
    if (result.success) {
      registered.push(capability.id)
    } else {
      errors.push({
        id: capability.id,
        error: result.error.type,
      })
    }
  }

  return { registered, errors }
}
