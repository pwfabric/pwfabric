/**
 * Host-owned, fail-closed execution decision for executable pack content.
 * A package request is a claim, never a grant. Trust pins must be supplied by
 * the host and bind both the source closure and the published artifact.
 *
 * This contract deliberately does not name a framework, browser, or transport.
 * It does not itself isolate code. A host may execute an isolated decision
 * only when it has an adapter for the exact profile and its security limits.
 */
export type ExecutionKind = 'block' | 'capability' | 'handler' | 'connector' | 'provider' | 'renderer'
/**
 * How an artifact runs. `native`: in the host's own realm, as the host's code
 * (only with `mode: 'trusted'`). The others are restricted profiles a host
 * runs through an adapter (`view/1`: data the host draws; `compute-js/1`,
 * `compute-wasm/1`: a sandboxed computation; `broker/1`: a host-owned read).
 */
export type ExecutionProfile = 'native' | 'view/1' | 'compute-js/1' | 'compute-wasm/1' | 'broker/1'
export type ExecutionMode = 'trusted' | 'isolated' | 'blocked'

export interface ExecutionIdentity {
  readonly appId: string
  readonly packId: string
  readonly packVersion: string
  readonly atomId: string
  readonly kind: ExecutionKind
  readonly sourceDigest: `sha256:${string}`
  readonly closureDigest: `sha256:${string}`
  readonly artifactDigest: `sha256:${string}`
  readonly placementId: string
}

/** Host supplied exact pin. No wildcards, semver ranges, or package claims. */
export interface ExecutionPin extends ExecutionIdentity {
  readonly mode: Exclude<ExecutionMode, 'blocked'>
  readonly profile: ExecutionProfile
  readonly grants: readonly string[]
  readonly policyEpoch: number
}

/** An unsigned package's declared needs. Never use it as an execution grant. */
export interface ExecutionRequest {
  readonly atomId: string
  readonly kind: ExecutionKind
  readonly profile: ExecutionProfile
  readonly requiredGrants: readonly string[]
  readonly optionalGrants?: readonly string[]
}

export type ExecutionDecision =
  | { readonly mode: 'trusted'; readonly pin: ExecutionPin }
  | { readonly mode: 'isolated'; readonly pin: ExecutionPin }
  | { readonly mode: 'blocked'; readonly reason: 'unknown' | 'identity' | 'request' | 'grant' | 'profile' | 'policy' }

const id = /^[a-z][a-z0-9_]{0,63}$/
/** An atom id as packs name them: `layout.container`, `file-dropzone`. */
const atom = /^[a-z][a-z0-9_.-]{0,127}$/
/** A pack or app id: `name`, `@scope/name` or `@pwpack/publisher/name`. */
const pack = /^(?:@[a-z0-9][a-z0-9._-]*\/)?(?:[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const semver = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/
const digest = /^sha256:[a-f0-9]{64}$/
const grant = /^[a-z][a-z0-9_]{0,63}$/

const IDENTITY_RULES = {
  appId: pack, packId: pack, packVersion: semver, atomId: atom, placementId: id,
  sourceDigest: digest, closureDigest: digest, artifactDigest: digest,
} as const

/** A part of an execution identity that has a required form. */
export type ExecutionIdentityPart = keyof typeof IDENTITY_RULES

/**
 * The parts of `identity` whose value this contract does not take, which is
 * why a decision on it is `blocked` for `identity`. Only the parts given are
 * judged, so a tool can name the cause before anything is compiled.
 */
export function executionIdentityFaults(identity: Partial<ExecutionIdentity>): ExecutionIdentityPart[] {
  return (Object.keys(IDENTITY_RULES) as ExecutionIdentityPart[]).filter((part) => identity[part] !== undefined && !IDENTITY_RULES[part].test(identity[part]))
}

/**
 * Resolve an execution request against host-owned exact pins.
 * Isolated execution is allowed only when the selected host has declared the
 * requested profile available. No framework or package may assert its own trust.
 */
export function decideExecution(
  identity: ExecutionIdentity,
  request: ExecutionRequest,
  pins: readonly ExecutionPin[],
  supportedProfiles: ReadonlySet<ExecutionProfile>,
  currentPolicyEpoch: number
): ExecutionDecision {
  const fields = ['appId','packId','packVersion','atomId','kind','sourceDigest','closureDigest','artifactDigest','placementId'] as const
  if (!identity || fields.some(k => !Object.hasOwn(identity,k) || typeof identity[k] !== 'string') || executionIdentityFaults(identity).length > 0) return { mode: 'blocked', reason: 'identity' }
  if (!request || Object.keys(request).some(k => !['atomId','kind','profile','requiredGrants','optionalGrants'].includes(k)) ||
    !Number.isSafeInteger(currentPolicyEpoch) || currentPolicyEpoch < 1 ||
    request.atomId !== identity.atomId || request.kind !== identity.kind ||
    !Array.isArray(request.requiredGrants) || !Array.isArray(request.optionalGrants ?? []) ||
    [...request.requiredGrants, ...(request.optionalGrants ?? [])].some(x => typeof x !== 'string' || !grant.test(x)) ||
    new Set([...request.requiredGrants, ...(request.optionalGrants ?? [])]).size !== request.requiredGrants.length + (request.optionalGrants ?? []).length ||
    request.requiredGrants.some(x => (request.optionalGrants ?? []).includes(x))) {
    return { mode: 'blocked', reason: 'request' }
  }
  const matches = pins.filter(pin =>
    fields.every(key => pin[key] === identity[key]))
  if (matches.length !== 1) return { mode: 'blocked', reason: matches.length ? 'policy' : 'unknown' }
  const pin = matches[0]
  if (!pin) return { mode: 'blocked', reason: 'unknown' }
  const kinds = pin.profile === 'native' ? ['block','capability','handler','connector','provider','renderer'] :
    pin.profile === 'view/1' ? ['block','renderer'] :
    pin.profile === 'broker/1' ? ['connector','provider'] : ['block','handler','capability']
  // Native execution is trust itself: never an isolated decision.
  if (pin.profile === 'native' && pin.mode !== 'trusted') return { mode: 'blocked', reason: 'policy' }
  if (!kinds.includes(identity.kind) || !['isolated','trusted'].includes(pin.mode) || pin.policyEpoch !== currentPolicyEpoch || pin.profile !== request.profile ||
    !['native', 'view/1', 'compute-js/1', 'compute-wasm/1', 'broker/1'].includes(pin.profile) ||
    !Array.isArray(pin.grants) || pin.grants.some(x => typeof x !== 'string' || !grant.test(x)) ||
    new Set(pin.grants).size !== pin.grants.length) {
    return { mode: 'blocked', reason: pin.profile !== request.profile || (pin.mode === 'isolated' && !supportedProfiles.has(pin.profile)) ? 'profile' : 'policy' }
  }
  if (pin.grants.some(g => !request.requiredGrants.includes(g) && !request.optionalGrants?.includes(g)) ||
    request.requiredGrants.some(grant => !pin.grants.includes(grant))) {
    return { mode: 'blocked', reason: 'grant' }
  }
  if (pin.mode === 'isolated' && !supportedProfiles.has(pin.profile)) return { mode: 'blocked', reason: 'profile' }
  const snapshot = Object.freeze({ ...pin, grants: Object.freeze([...pin.grants]) })
  return pin.mode === 'trusted' ? { mode: 'trusted', pin: snapshot } : { mode: 'isolated', pin: snapshot }
}
