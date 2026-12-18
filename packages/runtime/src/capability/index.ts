/**
 * Capability module: ids, type mapping and validation.
 *
 * The engine knows four capabilities: platform/persistence, platform/entities,
 * platform/navigation and platform/interaction. Their declarations are atoms
 * of the foundation pack (`atoms/capabilities/`), not engine code.
 *
 * @module @pwfabric/runtime/capability
 */

// ============================================================
// TYPE MAPPING (starter short-form ↔ full IDs)
//
// Translates between the short-form capability types and the full IDs.
// ============================================================

export {
  CAPABILITY_TYPE_TO_ID,
  CAPABILITY_TYPES,
  CAPABILITY_IDS,
  resolveCapabilityId,
  resolveCapabilityType,
  isKnownCapabilityType,
  // The canonical resolver every reader needed: accepts either spelling and
  // answers with the one id the registry, the pack's atoms and the drift guard
  // all agree on.
  canonicalCapabilityId,
  isCapability,
} from './type-mapping.js'

// ============================================================
// SURFACE CAPABILITY VALIDATION
// ============================================================

export {
  type CapabilityRequirement,
  type CapabilityValidationResult,
  validateSurfaceCapabilities,
} from './validation.js'

